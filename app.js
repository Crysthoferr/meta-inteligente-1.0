const $ = (id) => document.getElementById(id);
const money = (n) => (Number(n)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const colors = ['#3ddc97','#6ca8ff','#f6bd60','#c792ea','#ff8585','#58c4c7','#a7b2c5'];
const defaults = [{name:'Gasolina',icon:'⛽',value:0},{name:'Comida',icon:'🍽️',value:0},{name:'Manutenção da moto',icon:'🔧',value:0}];
let expenses = defaults.map(x=>({...x}));
let records = [];
let lastPlan = null;
let currentUserId = null;
// Controle de conexão e sincronização
let isOnline = navigator.onLine;
let syncInProgress = false;

// Identifica o usuário conectado
async function getCurrentUser() {
  const { data, error } = await window.supabaseClient.auth.getUser();

  if (error) throw error;

  if (!data.user) {
    throw new Error('Nenhum usuário autenticado.');
  }

  return data.user;
}


function getUserStorageKey(key) {
  if (!currentUserId) {
    throw new Error('Usuário ainda não identificado.');
  }

  return `${key}_${currentUserId}`;
}

// Migra os dados antigos apenas para a primeira conta
function migrateLegacyStorage() {
  const migrationKey = 'mi_legacy_migrated_user';
  const migratedUserId = localStorage.getItem(migrationKey);

  if (migratedUserId) return;

  const expensesKey = getUserStorageKey('mi_expenses');
  const recordsKey = getUserStorageKey('mi_records');

  const oldExpenses = localStorage.getItem('mi_expenses');
  const oldRecords = localStorage.getItem('mi_records');

  if (localStorage.getItem(expensesKey) === null && oldExpenses !== null) {
    localStorage.setItem(expensesKey, oldExpenses);
  }

  if (localStorage.getItem(recordsKey) === null && oldRecords !== null) {
    localStorage.setItem(recordsKey, oldRecords);
  }

  localStorage.setItem(migrationKey, currentUserId);
}



// Sincroniza as categorias com o Supabase,
// incluindo a exclusão das categorias removidas.
async function syncCategories() {
  const user = await getCurrentUser();

  // Busca as categorias de despesas já salvas na nuvem
  const { data: cloudCategories, error: fetchError } =
    await window.supabaseClient
      .from('categories')
      .select('name')
      .eq('user_id', user.id)
      .eq('type', 'expense');

  if (fetchError) throw fetchError;

  // Identifica categorias que existem na nuvem,
  // mas não existem mais na lista local
  for (const category of cloudCategories || []) {
    const stillExists = expenses.some(
      expense => expense.name === category.name
    );

    if (!stillExists) {
      const { error: deleteError } = await window.supabaseClient
        .from('categories')
        .delete()
        .eq('user_id', user.id)
        .eq('type', 'expense')
        .eq('name', category.name);

      if (deleteError) throw deleteError;
    }
  }

  // Prepara as categorias atuais para sincronização
  const data = expenses.map((expense, index) => ({
    user_id: user.id,
    name: expense.name,
    type: 'expense',
    icon: expense.icon || '📌',
    value: Number(expense.value) || 0,
    sort_order: index
  }));

  // Atualiza ou insere as categorias existentes
  if (data.length > 0) {
    const { error } = await window.supabaseClient
      .from('categories')
      .upsert(data, {
        onConflict: 'user_id,name'
      });

    if (error) throw error;
  }
}




// Sincroniza os registros diários com o Supabase
async function syncRecords() {
  const user = await getCurrentUser();

  const data = [];
  const currentIds = [];

  for (const record of records) {
    if (!record.incomeClientId) {
      record.incomeClientId = crypto.randomUUID();
    }

    if (!record.expenseClientId) {
      record.expenseClientId = crypto.randomUUID();
    }

    const occurredAt = new Date(
      record.date + 'T12:00:00'
    ).toISOString();

    if (Number(record.income) > 0) {
      currentIds.push(record.incomeClientId);

      data.push({
        user_id: user.id,
        client_id: record.incomeClientId,
        type: 'income',
        amount: Number(record.income),
        category: 'Ganhos do dia',
        description: record.note || null,
        occurred_at: occurredAt
      });
    }

    if (Number(record.expenses) > 0) {
      currentIds.push(record.expenseClientId);

      data.push({
        user_id: user.id,
        client_id: record.expenseClientId,
        type: 'expense',
        amount: Number(record.expenses),
        category: 'Gastos do dia',
        description: record.note || null,
        occurred_at: occurredAt
      });
    }
  }

  localStorage.setItem(
  getUserStorageKey('mi_records'),
  JSON.stringify(records)
);

  // Lista dos lançamentos já sincronizados deste usuário
  const storageKey = getUserStorageKey('mi_synced_record_clients');
  const savedIds = localStorage.getItem(storageKey);

  // Na primeira execução, registra os IDs atuais como referência
  const previousIds = savedIds
    ? JSON.parse(savedIds)
    : [...currentIds];

  // Envia ou atualiza os lançamentos
  if (data.length > 0) {
    const { error } = await window.supabaseClient
      .from('transactions')
      .upsert(data, {
        onConflict: 'user_id,client_id'
      });

    if (error) throw error;
  }

  // Identifica lançamentos que foram removidos do aplicativo
  const removedIds = previousIds.filter(
    id => !currentIds.includes(id)
  );

  // Exclui somente os lançamentos sincronizados anteriormente
  if (removedIds.length > 0) {
    const { error } = await window.supabaseClient
      .from('transactions')
      .delete()
      .eq('user_id', user.id)
      .in('client_id', removedIds);

    if (error) throw error;
  }

  // Atualiza a lista de IDs após a sincronização bem-sucedida
  localStorage.setItem(storageKey, JSON.stringify(currentIds));
}




// Carrega as categorias do Supabase
async function loadCloudCategories() {
  const user = await getCurrentUser();

  const { data, error } = await window.supabaseClient
    .from('categories')
    .select('name, icon, value, sort_order')
    .eq('user_id', user.id)
    .order('sort_order', { ascending: true });

  if (error) throw error;

  // Preserva categorias locais com alterações pendentes
  if (
    localStorage.getItem(getUserStorageKey('mi_categories_pending')) === 'true'
  ) {
    return;
  }

  if (data) {
    expenses = data.map(category => ({
      name: category.name,
      icon: category.icon || '📌',
      value: Number(category.value) || 0
    }));

    localStorage.setItem(
  getUserStorageKey('mi_expenses'),
  JSON.stringify(expenses)
);
    renderExpenses();
    renderWeekly();
  }
}


// Carrega os registros diários do Supabase
async function loadCloudRecords() {
  const user = await getCurrentUser();

  const { data, error } = await window.supabaseClient
    .from('transactions')
    .select('client_id, type, amount, description, occurred_at, category')
    .eq('user_id', user.id)
    .in('category', ['Ganhos do dia', 'Gastos do dia'])
    .order('occurred_at', { ascending: true });

  if (error) throw error;

  // Não substitui dados locais enquanto houver alterações pendentes
  if (
    localStorage.getItem(getUserStorageKey('mi_sync_pending')) === 'true'
  ) {
    return;
  }

  if (!data || data.length === 0) return;

  const grouped = {};

  data.forEach(transaction => {
    const date = new Date(transaction.occurred_at);
    const dateKey = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-');

    if (!grouped[dateKey]) {
      grouped[dateKey] = {
        id: dateKey,
        date: dateKey,
        income: 0,
        expenses: 0,
        note: '',
        incomeClientId: undefined,
        expenseClientId: undefined
      };
    }

    const record = grouped[dateKey];

    if (transaction.type === 'income') {
      record.income += Number(transaction.amount);
      record.incomeClientId = transaction.client_id;
    }

    if (transaction.type === 'expense') {
      record.expenses += Number(transaction.amount);
      record.expenseClientId = transaction.client_id;
    }

    if (transaction.description) {
      record.note = transaction.description;
    }
  });

  // Mantém registros locais que ainda não chegaram à nuvem
  const cloudRecords = Object.values(grouped);
  const mergedRecords = new Map(
    records.map(record => [record.date, record])
  );

  // Quando a mesma data existe nos dois lugares, prioriza a nuvem
  cloudRecords.forEach(record => {
    mergedRecords.set(record.date, record);
  });

  records = Array.from(mergedRecords.values())
  .sort((a, b) => a.date.localeCompare(b.date));

 localStorage.setItem(
    getUserStorageKey('mi_records'),
    JSON.stringify(records)
  );

  renderWeekly();
}




const todayISO = () => {const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
$('recordDate').value = todayISO();

function load() {
  try {
    expenses = JSON.parse(
      localStorage.getItem(getUserStorageKey('mi_expenses'))
    ) || defaults.map(x => ({ ...x }));

    records = JSON.parse(
      localStorage.getItem(getUserStorageKey('mi_records'))
    ) || [];
  } catch (error) {
    console.error('Erro ao carregar dados locais:', error);
    records = [];
    expenses = defaults.map(x => ({ ...x }));
  }

  renderExpenses();
  renderHistory();
  renderWeekly();
}




function persist() {
  // Marca que existem alterações aguardando sincronização
  localStorage.setItem(
    getUserStorageKey('mi_sync_pending'),
    'true'
  );

  // Marca alterações pendentes nas categorias
  localStorage.setItem(
    getUserStorageKey('mi_categories_pending'),
    'true'
  );

  // Salva os dados no espaço individual do usuário
  localStorage.setItem(
    getUserStorageKey('mi_expenses'),
    JSON.stringify(expenses)
  );

  localStorage.setItem(
    getUserStorageKey('mi_records'),
    JSON.stringify(records)
  );

  // Sincroniza os dados quando houver conexão
  syncPendingData();
}

// Sincroniza os dados pendentes com o Supabase
async function syncPendingData() {
  if (!navigator.onLine || !currentUserId || syncInProgress) {
    return;
  }

  syncInProgress = true;

  try {
    await syncCategories();
    localStorage.removeItem(
      getUserStorageKey('mi_categories_pending')
    );
    await syncRecords();

    localStorage.removeItem(
      getUserStorageKey('mi_sync_pending')
    );

    console.log('Dados sincronizados com sucesso.');
  } catch (error) {
    console.error('Erro na sincronização:', error);
    toast('Dados salvos localmente. Sincronização pendente.');
  } finally {
    syncInProgress = false;
  }
}

// Detecta quando a internet cai
window.addEventListener('offline', () => {
  isOnline = false;
  toast('Você está offline. Os dados serão sincronizados depois.');
});

// Detecta quando a internet volta
window.addEventListener('online', () => {
  isOnline = true;
  toast('Conexão restaurada. Sincronizando dados...');

  syncPendingData();
});


function renderExpenses() {
  $('expenseRows').innerHTML = '';

  expenses.forEach((e, i) => {
    const row = document.createElement('div');
    row.className = 'expense-row';

    row.innerHTML = `
      <span class="cat-icon">${e.icon || '•'}</span>
      <label>
        ${escapeHTML(e.name)}
        <input
          type="number"
          min="0"
          step="0.01"
          value="${Number(e.value) || 0}"
          data-expense="${i}"
          aria-label="Valor de ${escapeHTML(e.name)}"
        >
      </label>
      ${i >= 3
        ? `<button class="remove" data-remove="${i}" title="Remover categoria" aria-label="Remover">×</button>`
        : ''}
    `;

    $('expenseRows').appendChild(row);
  });

  document.querySelectorAll('[data-expense]').forEach(el => {
    el.addEventListener('input', () => {
      expenses[Number(el.dataset.expense)].value =
        Math.max(0, Number(el.value) || 0);
      persist();
    });
  });

  document.querySelectorAll('[data-remove]').forEach(el => {
    el.addEventListener('click', () => {
      expenses.splice(Number(el.dataset.remove), 1);
      persist();
      renderExpenses();
    });
  });
}


function escapeHTML(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
$('addExpense').addEventListener('click',()=>{
  const name=prompt('Nome da nova categoria:');if(!name||!name.trim())return;
  expenses.push({name:name.trim().slice(0,28),icon:'📌',value:0});persist();renderExpenses();
});


function calc(){
  const goal=Number($('goal').value),months=Number($('months').value),workdays=Number($('workdays').value),income=Number($('income').value);
  if(!(goal>0&&months>0&&Number.isInteger(months)&&workdays>=1&&workdays<=7&&income>=0)){toast('Confira a meta, o prazo, os dias de trabalho e os ganhos.');return;}
  const costs=expenses.reduce((s,e)=>s+(Number(e.value)||0),0);
  const workDays=months*52/12*workdays;
  const perDay=goal/workDays,net=income-costs,projection=Math.max(0,net)*workDays;
  const plan={goal,months,workdays,income,costs,workDays,perDay,net,projection};
  lastPlan=plan;
  $('savePerDay').textContent=money(perDay);$('savePerWeek').textContent=money(perDay*workdays)+' por semana';
  $('dailyNet').textContent=money(net);$('dailyCosts').textContent=money(costs);
  $('costShare').textContent=(income>0?(costs/income*100):0).toFixed(1).replace('.',',')+'% dos ganhos';
  $('projection').textContent=money(projection);
  $('projectionStatus').textContent=projection>=goal?'Projeção suficiente para a meta':'Projeção abaixo do objetivo';
  const notice=$('feasibility');
  if(net>=perDay){notice.className='notice good';notice.textContent=`Seu saldo estimado cobre a reserva diária necessária. Depois de separar ${money(perDay)} por dia de trabalho, sobrariam ${money(net-perDay)}.`;}
  else{notice.className='notice bad';notice.textContent=`Atenção: seu saldo estimado (${money(net)}) não cobre a reserva diária de ${money(perDay)}. Você precisaria aumentar os ganhos, reduzir custos ou ampliar o prazo.`;}
  drawExpenseChart(costs);drawAllocation(plan);$('results').classList.remove('hidden');
  $('calcStatus').textContent='Simulação atualizada.';$('results').scrollIntoView({behavior:'smooth',block:'start'});
}
$('calculate').addEventListener('click',()=>{
  $('calcStatus').textContent='Calculando seu plano…';$('calculate').disabled=true;
  setTimeout(()=>{calc();$('calculate').disabled=false;},450);
});
function drawExpenseChart(total){
  const canvas=$('expenseChart'),ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);
  const vals=expenses.map(e=>Math.max(0,Number(e.value)||0)),sum=vals.reduce((a,b)=>a+b,0);
  if(!sum){ctx.beginPath();ctx.arc(165,120,78,0,Math.PI*2);ctx.strokeStyle='#2a3b50';ctx.lineWidth=28;ctx.stroke();ctx.fillStyle='#8fa1b8';ctx.font='13px DM Sans';ctx.textAlign='center';ctx.fillText('Sem gastos',165,124);$('expenseLegend').innerHTML='<span class="hint">Adicione valores para visualizar as categorias.</span>';return;}
  let angle=-Math.PI/2;vals.forEach((v,i)=>{if(!v)return;const next=angle+v/sum*Math.PI*2;ctx.beginPath();ctx.arc(165,120,78,angle,next);ctx.strokeStyle=colors[i%colors.length];ctx.lineWidth=28;ctx.stroke();angle=next;});
  ctx.fillStyle='#edf4ff';ctx.textAlign='center';ctx.font='bold 14px Manrope';ctx.fillText(money(sum),165,116);ctx.fillStyle='#8fa1b8';ctx.font='10px DM Sans';ctx.fillText('total diário',165,133);
  $('expenseLegend').innerHTML=expenses.map((e,i)=>vals[i]>0?`<div class="legend-item"><i class="dot" style="background:${colors[i%colors.length]}"></i>${escapeHTML(e.name)} <b>${(vals[i]/sum*100).toFixed(0)}%</b></div>`:'').join('');
}
function drawAllocation(p){
  const items=[{name:'Despesas',value:p.costs,color:'#f6bd60'},{name:'Reserva da meta',value:Math.min(p.perDay,Math.max(0,p.net)),color:'#3ddc97'},{name:'Saldo livre estimado',value:Math.max(0,p.net-p.perDay),color:'#6ca8ff'}];
  const max=Math.max(p.income,...items.map(x=>x.value),1);
  $('allocation').innerHTML=items.map(x=>`<div class="allocation-row"><div class="allocation-label"><span>${x.name}</span><b>${money(x.value)}</b></div><div class="track"><div class="fill" style="width:${Math.min(100,x.value/max*100)}%;background:${x.color}"></div></div></div>`).join('');
}
function weekRecords(){const end=new Date(todayISO()+'T12:00:00');const start=new Date(end);start.setDate(end.getDate()-6);return records.filter(r=>{const d=new Date(r.date+'T12:00:00');return d>=start&&d<=end;});}


function renderWeekly(){
  const list=weekRecords(),income=list.reduce((s,r)=>s+r.income,0),cost=list.reduce((s,r)=>s+r.expenses,0),balance=income-cost;
  $('weekIncome').textContent=money(income);$('weekCosts').textContent=money(cost);$('weekBalance').textContent=money(balance);
  const target=lastPlan?lastPlan.perDay*lastPlan.workdays:0;
  $('weekSaved').textContent=money(Math.min(Math.max(0,balance),target));
  drawWeeklyChart();renderHistory();renderMonthly();drawBalanceEvolutionChart();
}


function drawWeeklyChart(){
  const c=$('weeklyChart'),ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
  const days=[];for(let i=6;i>=0;i--){const d=new Date(todayISO()+'T12:00:00');d.setDate(d.getDate()-i);const iso=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);days.push({iso,label:d.toLocaleDateString('pt-BR',{weekday:'short'}),record:records.find(r=>r.date===iso)});}
  const max=Math.max(10,...days.map(d=>Math.max(d.record?.income||0,d.record?.expenses||0)))*1.15;
  const left=42,top=20,chartH=175,base=top+chartH,slot=88;
  ctx.strokeStyle='#26364c';ctx.lineWidth=1;ctx.fillStyle='#8094ad';ctx.font='11px DM Sans';ctx.textAlign='right';
  for(let j=0;j<=4;j++){const y=top+chartH*j/4;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(700,y);ctx.stroke();ctx.fillText(Math.round(max*(1-j/4)),36,y+4);}
  days.forEach((d,i)=>{const x=left+12+i*slot;const a=d.record?.income||0,b=d.record?.expenses||0;const h1=a/max*chartH,h2=b/max*chartH;ctx.fillStyle='#3ddc97';ctx.fillRect(x,base-h1,22,h1);ctx.fillStyle='#f6bd60';ctx.fillRect(x+26,base-h2,22,h2);ctx.fillStyle='#91a4bb';ctx.textAlign='center';ctx.fillText(d.label,x+23,base+20);});
  ctx.textAlign='left';ctx.fillStyle='#3ddc97';ctx.fillRect(500,8,9,9);ctx.fillStyle='#aabbd0';ctx.fillText('Ganhos',514,17);ctx.fillStyle='#f6bd60';ctx.fillRect(575,8,9,9);ctx.fillStyle='#aabbd0';ctx.fillText('Gastos',589,17);
}


function drawMonthlyChart() {
  const c = $('monthlyChart');
  const ctx = c.getContext('2d');

  ctx.clearRect(0, 0, c.width, c.height);

  const month = $('monthPicker').value;
  const periods = [
    { label: '1–7', income: 0, expenses: 0 },
    { label: '8–14', income: 0, expenses: 0 },
    { label: '15–21', income: 0, expenses: 0 },
    { label: '22–28', income: 0, expenses: 0 },
    { label: '29–31', income: 0, expenses: 0 }
  ];

  records
    .filter(r => r.date.startsWith(month))
    .forEach(record => {
      const day = Number(record.date.slice(8, 10));
      const index = Math.min(4, Math.floor((day - 1) / 7));

      periods[index].income += Number(record.income) || 0;
      periods[index].expenses += Number(record.expenses) || 0;
    });

  const max = Math.max(
    10,
    ...periods.map(p => Math.max(p.income, p.expenses))
  ) * 1.15;

  const left = 42;
  const top = 20;
  const chartH = 175;
  const base = top + chartH;
  const slot = 125;

  ctx.strokeStyle = '#26364c';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#8094ad';
  ctx.font = '11px DM Sans';
  ctx.textAlign = 'right';

  for (let j = 0; j <= 4; j++) {
    const y = top + chartH * j / 4;

    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(700, y);
    ctx.stroke();

    ctx.fillText(
      Math.round(max * (1 - j / 4)),
      36,
      y + 4
    );
  }

  periods.forEach((period, i) => {
    const x = left + 16 + i * slot;

    const h1 = period.income / max * chartH;
    const h2 = period.expenses / max * chartH;

    ctx.fillStyle = '#3ddc97';
    ctx.fillRect(x, base - h1, 22, h1);

    ctx.fillStyle = '#f6bd60';
    ctx.fillRect(x + 26, base - h2, 22, h2);

    ctx.fillStyle = '#91a4bb';
    ctx.textAlign = 'center';
    ctx.fillText(period.label, x + 23, base + 20);
  });

  ctx.textAlign = 'left';

  ctx.fillStyle = '#3ddc97';
  ctx.fillRect(500, 8, 9, 9);

  ctx.fillStyle = '#aabbd0';
  ctx.fillText('Ganhos', 514, 17);

  ctx.fillStyle = '#f6bd60';
  ctx.fillRect(575, 8, 9, 9);

  ctx.fillStyle = '#aabbd0';
  ctx.fillText('Gastos', 589, 17);
}


function renderMonthly() {
  const month = $('monthPicker').value;

  if (!month) return;

  const monthlyRecords = records.filter(
    record => record.date.startsWith(month)
  );

  const income = monthlyRecords.reduce(
    (sum, record) => sum + (Number(record.income) || 0),
    0
  );

  const costs = monthlyRecords.reduce(
    (sum, record) => sum + (Number(record.expenses) || 0),
    0
  );

  const balance = income - costs;

  const [year, monthNumber] = month.split('-').map(Number);

  const previousDate = new Date(year, monthNumber - 2, 1);

  const previousMonth = [
    previousDate.getFullYear(),
    String(previousDate.getMonth() + 1).padStart(2, '0')
  ].join('-');

  const previousRecords = records.filter(
    record => record.date.startsWith(previousMonth)
  );

  const previousIncome = previousRecords.reduce(
    (sum, record) => sum + (Number(record.income) || 0),
    0
  );

  const previousCosts = previousRecords.reduce(
    (sum, record) => sum + (Number(record.expenses) || 0),
    0
  );

  const previousBalance = previousIncome - previousCosts;

  $('monthIncome').textContent = money(income);
  $('monthCosts').textContent = money(costs);
  $('monthBalance').textContent = money(balance);
  $('monthPrevious').textContent = money(previousBalance);

  // Calcula a variação percentual dos ganhos
  const incomeChange = previousIncome > 0
    ? ((income - previousIncome) / previousIncome) * 100
    : 0;

  // Calcula a variação percentual dos gastos
  const costsChange = previousCosts > 0
    ? ((costs - previousCosts) / previousCosts) * 100
    : 0;

  $('monthIncomeChange').textContent = `${incomeChange.toFixed(1)}%`;
  $('monthCostsChange').textContent = `${costsChange.toFixed(1)}%`;

  drawMonthlyChart();
}

function drawBalanceEvolutionChart() {
  const c = $('balanceEvolutionChart');
  const ctx = c.getContext('2d');

  ctx.clearRect(0, 0, c.width, c.height);

  const months = [];

  for (let i = 5; i >= 0; i--) {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - i);

    const key = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0')
    ].join('-');

    const income = records
      .filter(r => r.date.startsWith(key))
      .reduce((sum, r) => sum + (Number(r.income) || 0), 0);

    const expenses = records
      .filter(r => r.date.startsWith(key))
      .reduce((sum, r) => sum + (Number(r.expenses) || 0), 0);

    months.push({
      label: date.toLocaleDateString('pt-BR', { month: 'short' }),
      balance: income - expenses
    });
  }

  const max = Math.max(10, ...months.map(m => Math.abs(m.balance))) * 1.2;
  const left = 50;
  const top = 25;
  const chartH = 175;
  const base = top + chartH;
  const slot = 110;

  ctx.strokeStyle = '#26364c';
  ctx.lineWidth = 1;
  ctx.font = '11px DM Sans';

  for (let j = 0; j <= 4; j++) {
    const y = top + chartH * j / 4;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(700, y);
    ctx.stroke();
  }

  ctx.beginPath();

  months.forEach((month, i) => {
    const x = left + 25 + i * slot;
    const y = base - ((month.balance + max) / (2 * max)) * chartH;

    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });

  ctx.strokeStyle = '#3ddc97';
  ctx.lineWidth = 3;
  ctx.stroke();

  months.forEach((month, i) => {
    const x = left + 25 + i * slot;
    const y = base - ((month.balance + max) / (2 * max)) * chartH;

    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#3ddc97';
    ctx.fill();

    ctx.fillStyle = '#91a4bb';
    ctx.textAlign = 'center';
    ctx.fillText(month.label, x, base + 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '10px DM Sans';
    ctx.fillText(
      money(month.balance),
      x,
      y - 12
    );
  });
}



function renderHistory(){
  const body=$('historyBody');const sorted=[...records].sort((a,b)=>b.date.localeCompare(a.date));
  if(!sorted.length){body.innerHTML='<tr><td colspan="6" class="empty">Nenhum dia registrado ainda.</td></tr>';return;}
  body.innerHTML=sorted.map(r=>`<tr><td>${new Date(r.date+'T12:00:00').toLocaleDateString('pt-BR')}</td><td>${money(r.income)}</td><td>${money(r.expenses)}</td><td class="${r.income-r.expenses>=0?'positive':'negative'}">${money(r.income-r.expenses)}</td><td>${escapeHTML(r.note||'—')}</td><td><button class="delete-record" data-id="${r.id}" title="Excluir registro">Excluir</button></td></tr>`).join('');
  document.querySelectorAll('[data-id]').forEach(b=>b.addEventListener('click',()=>{if(confirm('Excluir este registro?')){records=records.filter(r=>r.id!==b.dataset.id);persist();renderWeekly();}}));
}



$('saveRecord').addEventListener('click',()=>{
  const date=$('recordDate').value,income=Number($('recordIncome').value),expensesValue=Number($('recordExpenses').value);
  if(!date||income<0||expensesValue<0||$('recordIncome').value===''||$('recordExpenses').value===''){ $('recordStatus').textContent='Informe data, ganhos e gastos válidos.';return;}
  const existing=records.findIndex(r=>r.date===date);

  const previous = existing >= 0 ? records[existing] : {};

  const item = {
    id: previous.id || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
    incomeClientId: previous.incomeClientId,
    expenseClientId: previous.expenseClientId,
    date,
    income,
    expenses: expensesValue,
    note: $('recordNote').value.trim()
  };

  if(existing>=0)records[existing]=item;else records.push(item);
  persist();renderWeekly();$('recordStatus').textContent='Registro salvo.';$('recordIncome').value='';$('recordExpenses').value='';$('recordNote').value='';toast('Dia registrado com sucesso!');
});
let toastTimer;function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),2400);}





// ==================================
// AUTENTICAÇÃO - SUPABASE
// ==================================

const authScreen = document.getElementById('auth-screen');
const authForm = document.getElementById('auth-form');
const authEmail = document.getElementById('auth-email');
const authPassword = document.getElementById('auth-password');
const authSubmit = document.getElementById('auth-submit');
const authToggle = document.getElementById('auth-toggle');
const authMessage = document.getElementById('auth-message');

let authMode = 'login';

function setAuthMessage(message) {
  authMessage.textContent = message;
}

authToggle.addEventListener('click', () => {
  authMode = authMode === 'login' ? 'signup' : 'login';

  authSubmit.textContent =
    authMode === 'login' ? 'Entrar' : 'Criar conta';

  authToggle.textContent =
    authMode === 'login' ? 'Criar uma conta' : 'Já tenho uma conta';

  setAuthMessage(
    authMode === 'login'
      ? 'Entre com seu e-mail e senha.'
      : 'Preencha os dados para criar sua conta.'
  );
});

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  const email = authEmail.value.trim();
  const password = authPassword.value;

  authSubmit.disabled = true;
  setAuthMessage('Aguarde...');

  try {
    if (authMode === 'signup') {
      const { data, error } =
        await window.supabaseClient.auth.signUp({
          email,
          password
        });

      if (error) throw error;

      if (!data.session) {
        setAuthMessage(
          'Conta criada! Confira seu e-mail e confirme o cadastro.'
        );
      }
    } else {
      const { error } =
        await window.supabaseClient.auth.signInWithPassword({
          email,
          password
        });

      if (error) throw error;
    }
  } catch (error) {
    setAuthMessage('Erro: ' + error.message);
  } finally {
    authSubmit.disabled = false;
  }
});


// Verifica se já existe uma sessão ativa
async function checkAuthSession() {
  const { data, error } =
    await window.supabaseClient.auth.getSession();

  if (error) {
    setAuthMessage('Erro ao verificar sessão: ' + error.message);
    return;
  }

  authScreen.style.display = data.session ? 'none' : 'flex';

  if (data.session) {
    currentUserId = data.session.user.id;
    migrateLegacyStorage();
    load();
    try {
      await loadCloudCategories();
      await loadCloudRecords();
      // Sincroniza alterações pendentes ao iniciar o aplicativo
      await syncPendingData();
    } catch (error) {
      console.error('Erro ao carregar dados da nuvem:', error);
      toast('Erro ao carregar dados da nuvem.');
    }
  }
}

// Acompanha alterações no login
window.supabaseClient.auth.onAuthStateChange((event, session) => {
  authScreen.style.display = session ? 'none' : 'flex';

  if (event === 'SIGNED_IN') {
    setTimeout(async () => {
      try {
        await loadCloudCategories();
        await loadCloudRecords();
      } catch (error) {
        console.error('Erro ao carregar dados da nuvem:', error);
        toast('Erro ao carregar dados da nuvem.');
      }
    }, 0);
  }
});

checkAuthSession();


// Acompanha alterações no login
window.supabaseClient.auth.onAuthStateChange((event, session) => {
  authScreen.style.display = session ? 'none' : 'flex';
  currentUserId = session ? session.user.id : null;

  if (event === 'SIGNED_IN') {
    setTimeout(async () => {
      try {
        currentUserId = session.user.id;
        migrateLegacyStorage();
        load();
        await loadCloudCategories();
      } catch (error) {
        console.error('Erro ao carregar categorias:', error);
        toast('Erro ao carregar categorias da nuvem.');
      }
    }, 0);
  }
});

checkAuthSession();

// Configura o relatório mensal
const monthPicker = $('monthPicker');

monthPicker.value = todayISO().slice(0, 7);

monthPicker.addEventListener('change', () => {
  renderMonthly();
});

// Abre a página de configurações
$('openSettings').addEventListener('click', () => {
  window.location.href = 'settings.html';
});