

async function loadAccount() {
  const emailElement = document.getElementById('accountEmail');

  try {
    // Verifica se existe uma sessão ativa
    const { data: sessionData, error: sessionError } =
      await window.supabaseClient.auth.getSession();

    if (sessionError) throw sessionError;

    // Sem sessão: volta para o login
    if (!sessionData.session) {
      window.location.href = 'index.html';
      return;
    }

    // Busca os dados do usuário autenticado
    const { data, error } =
      await window.supabaseClient.auth.getUser();

    if (error) throw error;

    emailElement.textContent =
      data.user.email || 'E-mail não disponível';

  } catch (error) {
    console.error('Erro ao carregar conta:', error);
    emailElement.textContent =
      'Não foi possível carregar a conta.';
  }
}


// Carrega as informações ao abrir a página
loadAccount();

// Atualiza a senha da conta
document.getElementById('changePassword').addEventListener('click', async () => {
  const newPassword = document.getElementById('newPassword').value;
  const confirmPassword = document.getElementById('confirmPassword').value;

  if (!newPassword || !confirmPassword) {
    alert('Preencha os dois campos de senha.');
    return;
  }

  if (newPassword.length < 6) {
    alert('A senha precisa ter pelo menos 6 caracteres.');
    return;
  }

  if (newPassword !== confirmPassword) {
    alert('As senhas não são iguais.');
    return;
  }

  const button = document.getElementById('changePassword');
  button.disabled = true;
  button.textContent = 'Atualizando...';

  try {
    const { error } = await window.supabaseClient.auth.updateUser({
      password: newPassword
    });

    if (error) throw error;

    alert('Senha atualizada com sucesso!');

    document.getElementById('newPassword').value = '';
    document.getElementById('confirmPassword').value = '';

  } catch (error) {
    console.error('Erro ao atualizar senha:', error);
    alert('Não foi possível atualizar a senha: ' + error.message);

  } finally {
    button.disabled = false;
    button.textContent = 'Atualizar senha';
  }
});

// Encerra a sessão do usuário
document.getElementById('logoutButton').addEventListener('click', async () => {
  const button = document.getElementById('logoutButton');

  const confirmLogout = confirm('Tem certeza que deseja sair da sua conta?');

  if (!confirmLogout) return;

  button.disabled = true;
  button.textContent = 'Saindo...';

  try {
    const { error } = await window.supabaseClient.auth.signOut({
      scope: 'local'
    });

    if (error) throw error;

    window.location.href = 'index.html';

  } catch (error) {
    console.error('Erro ao sair da conta:', error);
    alert('Não foi possível encerrar a sessão.');

    button.disabled = false;
    button.textContent = 'Sair da conta';
  }
});

// Exclui permanentemente a conta e seus dados
document.getElementById('deleteAccount').addEventListener('click', async () => {
  const confirmation = prompt(
    'Para confirmar a exclusão permanente, digite EXCLUIR MINHA CONTA:'
  );

  if (confirmation !== 'EXCLUIR MINHA CONTA') {
    alert('Confirmação incorreta. A conta não foi excluída.');
    return;
  }

  const button = document.getElementById('deleteAccount');
  button.disabled = true;
  button.textContent = 'Excluindo conta...';

  try {
    const { data: userData, error: userError } =
  await window.supabaseClient.auth.getUser();

if (userError || !userData.user) {
  throw new Error('Não foi possível identificar sua conta.');
}

const userId = userData.user.id;
    const { data, error } = await window.supabaseClient.functions.invoke(
      'delete-account',
      {
        body: {
          confirmation: 'DELETE_MY_ACCOUNT'
        }
      }
    );

    if (error) throw error;

    if (!data?.success) {
      throw new Error(data?.error || 'Não foi possível excluir a conta.');
    }

    // Remove somente os dados locais da conta excluída
const storageKeys = [
  'mi_sync_pending',
  'mi_categories_pending',
  'mi_expenses',
  'mi_records',
  'mi_synced_record_clients'
];

storageKeys.forEach(key => {
  localStorage.removeItem(`${key}_${userId}`);
});

  // Encerra a sessão local do usuário
try {
  const { error: signOutError } =
    await window.supabaseClient.auth.signOut({
      scope: 'local'
    });

  if (signOutError) {
    console.warn('Aviso ao encerrar sessão:', signOutError);
  }
} catch (signOutError) {
  console.warn('Não foi possível encerrar a sessão:', signOutError);
}

    alert('Sua conta e seus dados foram excluídos com sucesso!');

    window.location.href = 'index.html';

  } catch (error) {
    console.error('Erro ao excluir conta:', error);
    alert('Não foi possível excluir a conta: ' + error.message);

    button.disabled = false;
    button.textContent = 'Excluir minha conta permanentemente';
  }
});

// Volta para a página inicial
document.getElementById('backToHome').addEventListener('click', () => {
  window.location.href = 'index.html';
});