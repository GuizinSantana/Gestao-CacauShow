import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut, updateProfile, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, deleteUser, EmailAuthProvider, reauthenticateWithCredential, setPersistence, browserLocalPersistence, validatePassword } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, writeBatch, setDoc } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyA-Ryh9S0eoOm6WOVFq0MwkLQJgNti8D9M",
  authDomain: "doce-gestao-22c10.firebaseapp.com",
  projectId: "doce-gestao-22c10",
  storageBucket: "doce-gestao-22c10.firebasestorage.app",
  messagingSenderId: "251541903165",
  appId: "1:251541903165:web:79dfcfb0e03be8afbed754"
};
const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);
auth.languageCode = 'pt-BR';
function freshEmailActionSettings(purpose) {
  // O Firebase cria um oobCode de uso único para CADA envio. A URL de
  // continuação também recebe um identificador e uma finalidade diferentes.
  const requestId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const url = new URL('https://guizinsantana.github.io/Gestao-CacauShow/');
  url.searchParams.set('emailAction', purpose);
  url.searchParams.set('requestId', requestId);
  return { url: url.toString(), handleCodeInApp: false };
}
async function sendFreshVerificationEmail(user) {
  await sendEmailVerification(user, freshEmailActionSettings('verify'));
}
let currentUser = null;
let authFlowBusy = false;
let saveQueue = Promise.resolve();
let authReady = false;

const STORAGE_KEY = 'doceGestao.v01';
const $ = (id) => document.getElementById(id);
const money = (value) => Number(value || 0).toLocaleString('pt-BR', {style:'currency',currency:'BRL'});
const number = (value) => Number(value || 0).toLocaleString('pt-BR');
const today = () => new Date().toISOString().slice(0,10);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DEFAULT_DASHBOARD_WIDGETS = ['totalInvested','totalRevenue','grossProfit','profitMargin'];
const DASHBOARD_WIDGETS = [
 {id:'totalInvested',title:'Total investido',icon:'↓',help:'Compras registradas',format:'money',value:t=>t.invested},
 {id:'totalRevenue',title:'Faturamento',icon:'↗',help:'Vendas registradas',format:'money',value:t=>t.revenue},
 {id:'grossProfit',title:'Lucro bruto',icon:'✦',help:'Vendas menos custo vendido',format:'money',value:t=>t.profit,highlight:true},
 {id:'profitMargin',title:'Margem de lucro',icon:'％',help:'Lucro bruto sobre faturamento',format:'percent',value:t=>t.margin},
 {id:'stockCost',title:'Valor em estoque',icon:'▣',help:'Custo dos produtos ainda disponíveis',format:'money',value:t=>t.stockCost},
 {id:'stockUnits',title:'Unidades em estoque',icon:'▤',help:'Quantidade total disponível',format:'number',value:t=>t.stock},
 {id:'productCount',title:'Produtos cadastrados',icon:'◇',help:'Itens diferentes no catálogo',format:'number',value:t=>t.productCount},
 {id:'purchaseCount',title:'Compras realizadas',icon:'↓',help:'Quantidade de compras registradas',format:'number',value:t=>t.purchaseCount},
 {id:'salesCount',title:'Vendas realizadas',icon:'↗',help:'Quantidade de vendas registradas',format:'number',value:t=>t.salesCount},
 {id:'unitsSold',title:'Unidades vendidas',icon:'✓',help:'Total de unidades que já saíram',format:'number',value:t=>t.unitsSold},
 {id:'costSold',title:'Custo vendido',icon:'⌁',help:'Custo das unidades vendidas',format:'money',value:t=>t.cost},
 {id:'stockPotentialRevenue',title:'Valor potencial do estoque',icon:'R$',help:'Estoque atual × preço de venda',format:'money',value:t=>t.stockPotentialRevenue},
 {id:'averageTicket',title:'Ticket médio',icon:'◉',help:'Faturamento médio por venda',format:'money',value:t=>t.averageTicket},
 {id:'lowStockCount',title:'Estoque baixo/zerado',icon:'!',help:'Produtos com até 2 unidades',format:'number',value:t=>t.lowStockCount}
];
let state = {products:[],purchases:[],sales:[],dashboardWidgets:[...DEFAULT_DASHBOARD_WIDGETS]};
let toastTimer;
function saveState(){
  renderAll();
  if(!currentUser || !authReady) return;
  const snapshot=JSON.parse(JSON.stringify(state));
  const user=currentUser;
  saveQueue=saveQueue.then(()=>persistCloudState(user,snapshot)).then(()=>{
    if(currentUser?.uid===user.uid) $('cloudStatus').textContent='Sincronizado na nuvem';
  }).catch(error=>{
    console.error('Falha ao salvar no Firestore:',error);
    if(currentUser?.uid===user.uid){$('cloudStatus').textContent='Falha na sincronização';toast('Não foi possível sincronizar. Confira sua conexão.');}
  });
}
async function readCloudState(user){
  const root=['usuarios',user.uid];
  const [products,purchases,sales,settings]=await Promise.all([
    getDocs(collection(db,...root,'produtos')),
    getDocs(collection(db,...root,'compras')),
    getDocs(collection(db,...root,'vendas')),
    getDocs(collection(db,...root,'configuracoes'))
  ]);
  const config=settings.docs.find(d=>d.id==='painel');
  return {
    products:products.docs.map(d=>({id:d.id,...d.data()})),
    purchases:purchases.docs.map(d=>({id:d.id,...d.data()})),
    sales:sales.docs.map(d=>({id:d.id,...d.data()})),
    dashboardWidgets:Array.isArray(config?.data()?.widgets)?config.data().widgets:[...DEFAULT_DASHBOARD_WIDGETS]
  };
}
async function persistCollection(user,name,items){
  const ref=collection(db,'usuarios',user.uid,name);
  const existing=await getDocs(ref);
  const wanted=new Set(items.map(item=>String(item.id)));
  const ops=[];
  existing.docs.forEach(s=>{if(!wanted.has(s.id))ops.push({kind:'delete',ref:s.ref});});
  items.forEach(item=>{const {id,...data}=item;ops.push({kind:'set',ref:doc(ref,String(id)),data});});
  // Firestore allows at most 500 writes per batch; use safe chunks.
  for(let i=0;i<ops.length;i+=400){
    const batch=writeBatch(db);
    ops.slice(i,i+400).forEach(op=>op.kind==='delete'?batch.delete(op.ref):batch.set(op.ref,op.data));
    await batch.commit();
  }
}
async function persistCloudState(user,snapshot){
  await Promise.all([
    persistCollection(user,'produtos',snapshot.products),
    persistCollection(user,'compras',snapshot.purchases),
    persistCollection(user,'vendas',snapshot.sales),
    setDoc(doc(db,'usuarios',user.uid,'configuracoes','painel'),{widgets:snapshot.dashboardWidgets||[...DEFAULT_DASHBOARD_WIDGETS]})
  ]);
}
function authErrorMessage(error){
  const code=error?.code||'';
  if(code.includes('email-already-in-use'))return 'Este e-mail já possui uma conta. Entre com ele ou use outro e-mail.';
  if(code.includes('invalid-email'))return 'Informe um endereço de e-mail válido.';
  if(code.includes('password-does-not-meet-requirements'))return 'Sua senha antiga não atende mais à política de segurança. Use “Esqueci minha senha” para criar uma nova com pelo menos 8 caracteres, incluindo maiúscula e minúscula.';
  if(code.includes('weak-password'))return 'A senha precisa ter pelo menos 8 caracteres, incluindo uma letra maiúscula e uma minúscula.';
  if(code.includes('user-not-found')||code.includes('wrong-password')||code.includes('invalid-credential'))return 'E-mail ou senha incorretos.';
  if(code.includes('too-many-requests'))return 'Muitas tentativas. Aguarde um pouco e tente novamente.';
  if(code.includes('unauthorized-domain'))return 'Este domínio não está autorizado no Firebase Authentication. Adicione o domínio nas configurações do Firebase.';
  if(code.includes('operation-not-allowed'))return 'Ative o método E-mail/senha em Firebase Authentication > Método de login.';
  if(code.includes('network-request-failed'))return 'Falha de conexão. Verifique sua internet e tente novamente.';
  return `Não foi possível concluir a operação (${code||'erro desconhecido'}). Confira o console do navegador.`;
}
function setAuthMessage(message){$('authMessage').textContent=message;}
function setAuthMode(mode){
  const creating=mode==='signup';
  $('authNameField').hidden=!creating;
  $('authSubmitBtn').textContent=creating?'Criar conta':'Entrar';
  $('authTitle').textContent=creating?'Crie sua conta':'Acesse sua conta';
  $('authDescription').textContent=creating?'Cadastre seu e-mail para começar a controlar seu estoque.':'Entre com seu e-mail e senha para acessar seus dados.';
  $('authModeSignup').classList.toggle('selected',creating);
  $('authModeLogin').classList.toggle('selected',!creating);
  $('forgotPasswordBtn').hidden=creating;
  $('authForm').dataset.mode=mode;
  $('passwordField').hidden=false;
  $('passwordInput').required=true;
  $('passwordInput').minLength=creating?8:1;
  $('passwordInput').placeholder=creating?'Mínimo de 8 caracteres':'Digite sua senha';
  $('passwordInput').autocomplete=creating?'new-password':'current-password';
  $('forgotPasswordBtn').hidden=creating;
  setAuthMessage(creating?'Cada conta terá seus próprios produtos, compras, vendas e relatórios. Você receberá um link para confirmar seu e-mail.':'Entre com seu e-mail e senha. O link de confirmação só é necessário na criação da conta.');
}
$('authModeSignup').addEventListener('click',()=>setAuthMode('signup'));
$('authModeLogin').addEventListener('click',()=>setAuthMode('login'));
$('authForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const mode=$('authForm').dataset.mode||'signup';
  const name=$('accountNameInput').value.trim();
  const email=$('emailInput').value.trim().toLowerCase();
  const password=$('passwordInput').value;
  if(mode==='signup'&&!name){setAuthMessage('Digite seu nome para continuar.');$('accountNameInput').focus();return;}
  if(!email){setAuthMessage('Informe seu e-mail.');$('emailInput').focus();return;}
  if(mode==='login'){
    if(!password){setAuthMessage('Digite sua senha para entrar.');$('passwordInput').focus();return;}
    $('authSubmitBtn').disabled=true;
    authFlowBusy=true;
    try{
      await setPersistence(auth,browserLocalPersistence);
      const credential=await signInWithEmailAndPassword(auth,email,password);
      await credential.user.reload();
      if(!credential.user.emailVerified){
        await sendFreshVerificationEmail(credential.user);
        await signOut(auth);
        setAuthMessage('Seu e-mail ainda não foi confirmado. Enviamos um novo link; confirme-o e depois entre com sua senha.');
      }else{
        await activateUser(auth.currentUser);
      }
    }catch(error){
      console.error('Erro ao entrar:',error);
      setAuthMessage(authErrorMessage(error));
    }finally{
      authFlowBusy=false;
      $('authSubmitBtn').disabled=false;
    }
    return;
  }
  if(mode==='signup'){
    if(password.length<8){setAuthMessage('A senha precisa ter pelo menos 8 caracteres.');$('passwordInput').focus();return;}
    try{
      const passwordStatus=await validatePassword(auth,password);
      if(!passwordStatus.isValid){
        const missing=[];
        if(passwordStatus.containsUppercaseLetter===false)missing.push('uma letra maiúscula');
        if(passwordStatus.containsLowercaseLetter===false)missing.push('uma letra minúscula');
        if(passwordStatus.meetsMinPasswordLength===false)missing.push('pelo menos 8 caracteres');
        setAuthMessage(`A senha não atende à política do Firebase. Inclua ${missing.join(' e ')||'os requisitos de segurança configurados'}.`);
        $('passwordInput').focus();return;
      }
    }catch(validationError){
      console.warn('Não foi possível consultar a política de senha do Firebase:',validationError);
    }
  }
  $('authSubmitBtn').disabled=true;
  authFlowBusy=true;
  try{
    if(mode==='signup'){
      // Primeiro cria a conta e dispara a verificação. Assim, uma falha ao
      // gravar o perfil no Firestore não faz o cadastro parecer ter falhado.
      const credential=await createUserWithEmailAndPassword(auth,email,password);
      let verificationSent=false;
      let verificationError=null;
      try{
        await sendFreshVerificationEmail(credential.user);
        verificationSent=true;
      }catch(error){
        verificationError=error;
        console.error('Conta criada, mas não foi possível enviar o e-mail de verificação:',error);
      }

      // Nome e perfil são complementares: falhas aqui não desfazem nem
      // invalidam a conta já criada no Firebase Authentication.
      try{
        await updateProfile(credential.user,{displayName:name});
      }catch(error){
        console.warn('Não foi possível atualizar o nome do perfil:',error);
      }
      try{
        await setDoc(doc(db,'usuarios',credential.user.uid,'perfil','dados'),{name,email,createdAt:new Date().toISOString()},{merge:true});
      }catch(error){
        console.warn('Conta criada, mas o perfil não foi salvo no Firestore:',error);
      }

      await signOut(auth);
      setAuthMode('login');
      $('emailInput').value=email;
      $('passwordInput').value='';
      if(verificationSent){
        setAuthMessage('Conta criada com sucesso! Enviamos um link de confirmação para seu e-mail. Abra esse link uma única vez para confirmar o endereço. Depois, entre normalmente com e-mail e senha. Confira também o spam.');
      }else{
        setAuthMessage(`Sua conta foi criada, mas não conseguimos enviar o e-mail de confirmação (${verificationError?.code||'erro de envio'}). Tente entrar com seu e-mail e senha para solicitar um novo link de confirmação.`);
      }
    }
  }catch(error){
    console.error('Erro na autenticação:',error);
    setAuthMessage(authErrorMessage(error));
  }finally{
    authFlowBusy=false;
    $('authSubmitBtn').disabled=false;
  }
});
$('forgotPasswordBtn').addEventListener('click',async()=>{
  const email=$('emailInput').value.trim().toLowerCase();
  if(!email){setAuthMessage('Digite seu e-mail no campo acima para receber o link de redefinição.');$('emailInput').focus();return;}
  const button=$('forgotPasswordBtn');
  if(button.disabled)return;
  button.disabled=true;
  button.textContent='Enviando link...';
  try{
    // Não reutiliza a ação de verificação. O Firebase emite um novo código
    // oobCode de redefinição a cada chamada, separado do código de cadastro.
    await sendPasswordResetEmail(auth,email,freshEmailActionSettings('resetPassword'));
    setAuthMessage('Enviamos um link exclusivo para redefinir sua senha. Ele é diferente do link de confirmação do cadastro e cada novo pedido gera outro código. Use o e-mail mais recente.');
  }catch(error){
    console.error('Erro ao enviar redefinição de senha:',error);
    setAuthMessage(authErrorMessage(error));
  }finally{
    button.disabled=false;
    button.textContent='Esqueci minha senha';
  }
});
$('logoutBtn').addEventListener('click',async()=>{
  const button=$('logoutBtn');
  if(button.disabled || !auth.currentUser || authFlowBusy)return;
  if(!confirm('Deseja sair da sua conta?'))return;
  const originalText=button.textContent;
  button.disabled=true;
  button.textContent='Saindo...';
  authFlowBusy=true;
  try{
    // Aguarda gravações pendentes antes de encerrar a sessão.
    await saveQueue;
    await signOut(auth);
    currentUser=null;
    authReady=false;
    state={products:[],purchases:[],sales:[],dashboardWidgets:[...DEFAULT_DASHBOARD_WIDGETS]};
    $('appShell').hidden=true;
    $('authScreen').hidden=false;
    $('deleteAccountBtn').hidden=true;
    $('accountPhone').textContent='';
    $('passwordInput').value='';
    setAuthMode('login');
    setAuthMessage('Você saiu da sua conta. Para entrar novamente, informe seu e-mail e senha.');
  }catch(error){
    console.error('Erro ao sair da conta:',error);
    toast(`Não foi possível sair da conta: ${authErrorMessage(error)}`);
  }finally{
    authFlowBusy=false;
    button.disabled=false;
    button.textContent=originalText;
  }
});
$('deleteAccountBtn').addEventListener('click',()=>{
  $('deleteAccountPassword').value='';
  $('deleteAccountPhrase').value='';
  $('deleteAccountError').textContent='';
  $('accountDialog').showModal();
});
$('closeAccountDialog').addEventListener('click',()=>$('accountDialog').close());
$('cancelDeleteAccount').addEventListener('click',()=>$('accountDialog').close());
$('confirmDeleteAccount').addEventListener('click',async()=>{
  const user=auth.currentUser;
  const password=$('deleteAccountPassword').value;
  const phrase=$('deleteAccountPhrase').value.trim().toUpperCase();
  const button=$('confirmDeleteAccount');
  if(!user||!user.email){$('deleteAccountError').textContent='Não foi possível identificar sua conta. Entre novamente.';return;}
  if(!password){$('deleteAccountError').textContent='Digite sua senha para confirmar a exclusão.';return;}
  if(phrase!=='EXCLUIR'){$('deleteAccountError').textContent='Digite EXCLUIR no campo de confirmação.';return;}
  if(!confirm('Esta ação é permanente. Deseja realmente excluir sua conta e todos os dados dela?'))return;
  if(button.disabled)return;
  button.disabled=true;
  button.textContent='Excluindo...';
  authFlowBusy=true;
  $('deleteAccountError').textContent='Confirmando sua senha e excluindo seus dados...';
  authReady=false;
  try{
    await saveQueue;
    const credential=EmailAuthProvider.credential(user.email,password);
    await reauthenticateWithCredential(user,credential);
    const collectionNames=['produtos','compras','vendas','configuracoes','perfil'];
    const snapshots=await Promise.all(collectionNames.map(name=>getDocs(collection(db,'usuarios',user.uid,name))));
    const refs=snapshots.flatMap(snapshot=>snapshot.docs.map(item=>item.ref));
    for(let i=0;i<refs.length;i+=400){
      const batch=writeBatch(db);
      refs.slice(i,i+400).forEach(ref=>batch.delete(ref));
      await batch.commit();
    }
    await deleteUser(user);
    currentUser=null;
    authReady=false;
    state={products:[],purchases:[],sales:[],dashboardWidgets:[...DEFAULT_DASHBOARD_WIDGETS]};
    $('accountDialog').close();
    $('appShell').hidden=true;
    $('authScreen').hidden=false;
    $('deleteAccountBtn').hidden=true;
    $('emailInput').value='';
    $('passwordInput').value='';
    setAuthMode('signup');
    setAuthMessage('Sua conta e os dados vinculados a ela foram excluídos permanentemente.');
  }catch(error){
    console.error('Erro ao excluir conta:',error);
    const code=error?.code||'';
    if(code.includes('wrong-password')||code.includes('invalid-credential')){
      $('deleteAccountError').textContent='Senha incorreta. Confira e tente novamente.';
    }else if(code.includes('requires-recent-login')){
      $('deleteAccountError').textContent='Por segurança, o Firebase exige uma autenticação recente. Saia da conta, entre novamente e repita a exclusão.';
    }else if(code.includes('permission-denied')){
      $('deleteAccountError').textContent='O Firestore bloqueou a exclusão. Confira as regras de acesso; a conta ainda não foi excluída.';
    }else{
      $('deleteAccountError').textContent=`Não foi possível concluir a exclusão (${code||'erro desconhecido'}). Seus dados podem não ter sido totalmente removidos.`;
    }
    if(auth.currentUser)await activateUser(auth.currentUser);
  }finally{
    authFlowBusy=false;
    button.disabled=false;
    button.textContent='Excluir conta permanentemente';
  }
});
async function activateUser(user){
  if(!user)return;
  currentUser=user;
  $('authScreen').hidden=true;
  $('appShell').hidden=false;
  $('deleteAccountBtn').hidden=false;
  $('accountPhone').textContent=[user.displayName,user.email].filter(Boolean).join(' · ');
  $('cloudStatus').textContent='Carregando seus dados...';
  authReady=false;
  try{
    const profileSnap=await getDoc(doc(db,'usuarios',user.uid,'perfil','dados'));
    const savedName=profileSnap.exists()?profileSnap.data().name:'';
    if(savedName)$('accountPhone').textContent=[savedName,user.email].filter(Boolean).join(' · ');
    const loaded=await readCloudState(user);
    if(currentUser?.uid!==user.uid)return;
    state=loaded;
    authReady=true;
    renderAll();
    if(!$('purchaseLines').children.length)addPurchaseLine();
    if(!$('saleLines').children.length)addSaleLine();
    $('cloudStatus').textContent='Sincronizado na nuvem';
  }catch(error){
    console.error('Erro ao carregar dados do Firestore:',error);
    $('cloudStatus').textContent='Erro ao carregar dados';
    toast('Erro ao carregar seus dados. Verifique as regras do Firestore.');
  }
}
// A persistência local mantém a sessão ao atualizar ou fechar/abrir o navegador.
// A sessão só é encerrada pelo botão Sair, pelo fluxo de cadastro ou pela exclusão.
await setPersistence(auth,browserLocalPersistence);
onAuthStateChanged(auth,async user=>{
  if(authFlowBusy)return;
  currentUser=user;
  if(!user){
    authReady=false;
    state={products:[],purchases:[],sales:[],dashboardWidgets:[...DEFAULT_DASHBOARD_WIDGETS]};
    $('authScreen').hidden=false;
    $('appShell').hidden=true;
    $('deleteAccountBtn').hidden=true;
    $('accountPhone').textContent='';
    return;
  }
  try{
    await user.reload();
    // Ignora callbacks antigos se a conta mudou durante a atualização.
    if(auth.currentUser?.uid!==user.uid)return;
    if(!auth.currentUser.emailVerified){
      $('authScreen').hidden=false;
      $('appShell').hidden=true;
      $('deleteAccountBtn').hidden=true;
      setAuthMessage('Confirme seu e-mail pelo link enviado na criação da conta. Depois, entre com sua senha.');
      return;
    }
    await activateUser(auth.currentUser);
  }catch(error){
    console.error('Não foi possível restaurar a sessão:',error);
    // Não chama signOut em caso de falha de rede: preserva a sessão local.
    $('authScreen').hidden=false;
    $('appShell').hidden=true;
    setAuthMessage('Não foi possível validar sua sessão por enquanto. Confira sua conexão e atualize novamente; sua conta não foi desconectada.');
  }
});
function uid(){return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()+Math.random())}
function toast(message){const el=$('toast');el.textContent=message;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),2800)}
function fmtDate(date){if(!date)return '—';const [y,m,d]=date.split('-');return `${d}/${m}/${y}`}
function productById(id){return state.products.find(p=>p.id===id)}
function totals(){const invested=state.purchases.reduce((s,p)=>s+Number(p.total||0),0);const revenue=state.sales.reduce((s,p)=>s+Number(p.revenue||0),0);const cost=state.sales.reduce((s,p)=>s+Number(p.cost||0),0);const profit=revenue-cost;const stock=state.products.reduce((s,p)=>s+Number(p.stock||0),0);const stockCost=state.products.reduce((s,p)=>s+Number(p.stock||0)*Number(p.avgCost||0),0);const productCount=state.products.length,purchaseCount=state.purchases.length,salesCount=state.sales.length,unitsSold=state.products.reduce((s,p)=>s+Number(p.sold||0),0),stockPotentialRevenue=state.products.reduce((s,p)=>s+Number(p.stock||0)*Number(p.price||0),0),averageTicket=salesCount?revenue/salesCount:0,lowStockCount=state.products.filter(p=>Number(p.stock||0)<=2).length;return {invested,revenue,cost,profit,margin:revenue?profit/revenue*100:0,returnRate:cost?profit/cost*100:0,stock,stockCost,productCount,purchaseCount,salesCount,unitsSold,stockPotentialRevenue,averageTicket,lowStockCount}}
function showPage(page){document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id===`page-${page}`));document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===page));const titles={dashboard:'Painel de controle',products:'Produtos e estoque',purchases:'Compras',sales:'Vendas',reports:'Relatórios'};$('pageTitle').textContent=titles[page]||'Visão geral';$('sidebar').classList.remove('open');if(page==='purchases'&&!$('purchaseLines').children.length)addPurchaseLine();if(page==='sales'&&!$('saleLines').children.length)addSaleLine();renderAll()}
document.querySelectorAll('.nav-item').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.page)));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.go)));
$('mobileMenu').addEventListener('click',()=>$('sidebar').classList.toggle('open'));
$('todayLabel').textContent=new Date().toLocaleDateString('pt-BR',{weekday:'short',day:'2-digit',month:'short',year:'numeric'});
$('purchaseDate').value=today();$('saleDate').value=today();
function renderAll(){renderDashboard();renderProducts();renderHistories();renderReports();refreshLineSelects()}
function renderDashboard(){const t=totals();const selected=Array.isArray(state.dashboardWidgets)?state.dashboardWidgets:DEFAULT_DASHBOARD_WIDGETS;$('dashboardMetrics').innerHTML=selected.map(id=>{const w=DASHBOARD_WIDGETS.find(item=>item.id===id);if(!w)return '';const raw=w.value(t);const display=w.format==='money'?money(raw):w.format==='percent'?`${Number(raw).toFixed(1).replace('.',',')}%`:number(raw);return `<article class="metric-card ${w.highlight?'highlight':''}"><div class="metric-top"><span>${w.title}</span><span class="metric-icon">${w.icon}</span></div><strong>${display}</strong><small>${w.help}</small></article>`}).join('')||'<div class="dashboard-empty">Nenhum indicador selecionado. Clique em “Personalizar painel” para adicionar os dados que deseja acompanhar.</div>';$('productCount').textContent=number(state.products.length);$('stockCount').textContent=number(t.stock);$('stockCost').textContent=money(t.stockCost);$('stockNote').textContent=state.products.length?`${t.lowStockCount} produto(s) com estoque baixo ou zerado.`:'Cadastre seus primeiros produtos para acompanhar o estoque.';
 const rows=state.products.slice().sort((a,b)=>b.sold-a.sold).slice(0,5);$('dashboardProducts').innerHTML=rows.length?rows.map(productRowDashboard).join(''):'<tr><td colspan="6" class="empty-cell">Nenhum produto cadastrado.</td></tr>';
 const activity=[...state.purchases.map(p=>({...p,type:'Compra'})),...state.sales.map(p=>({...p,type:'Venda'}))].sort((a,b)=>(b.createdAt||b.date||'').localeCompare(a.createdAt||a.date||'')).slice(0,5);$('recentActivity').innerHTML=activity.length?activity.map(a=>`<div class="activity-item"><div class="activity-left"><div class="activity-symbol">${a.type==='Compra'?'↓':'↗'}</div><div><strong>${a.type}</strong><small>${fmtDate(a.date)} · ${(a.lines||[]).length} produto(s)</small></div></div><div class="activity-value">${money(a.type==='Compra'?a.total:a.revenue)}</div></div>`).join(''):'<div class="empty-state">Nenhuma movimentação registrada.</div>'}
function productRowDashboard(p){const unitProfit=p.price-p.avgCost;const margin=p.price?unitProfit/p.price*100:0;return `<tr><td class="product-cell"><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.code||'Sem código')}</small></td><td>${number(p.stock)}</td><td>${money(p.avgCost)}</td><td>${money(p.price)}</td><td class="profit-positive">${money(unitProfit)}</td><td>${margin.toFixed(1).replace('.',',')}%</td></tr>`}
function renderProducts(){const q=$('productSearch').value.trim().toLowerCase();const minQty=val('stockQtyMin'),maxQty=val('stockQtyMax'),minCost=val('stockCostMin'),maxCost=val('stockCostMax');let list=state.products.filter(p=>p.name.toLowerCase().includes(q)||(p.code||'').toLowerCase().includes(q)).filter(p=>(minQty===null||p.stock>=minQty)&&(maxQty===null||p.stock<=maxQty)&&(minCost===null||p.stock*p.avgCost>=minCost)&&(maxCost===null||p.stock*p.avgCost<=maxCost));const sort=$('stockSort').value;const sorts={'name-asc':(a,b)=>a.name.localeCompare(b.name),'name-desc':(a,b)=>b.name.localeCompare(a.name),'qty-desc':(a,b)=>b.stock-a.stock,'qty-asc':(a,b)=>a.stock-b.stock,'stockvalue-desc':(a,b)=>b.stock*b.avgCost-a.stock*a.avgCost,'stockvalue-asc':(a,b)=>a.stock*a.avgCost-b.stock*b.avgCost,'cost-desc':(a,b)=>b.avgCost-a.avgCost,'price-desc':(a,b)=>b.price-a.price,'profit-desc':(a,b)=>(b.price-b.avgCost)-(a.price-a.avgCost)};list.sort(sorts[sort]||sorts['name-asc']);$('productResultCount').textContent=`${list.length} produto(s)`;$('stockValueDisplay').textContent=money(totals().stockCost);$('productsTable').innerHTML=list.length?list.map(p=>{const margin=p.price?(p.price-p.avgCost)/p.price*100:0;const stockClass=p.stock===0?'zero':p.stock<=2?'low':'';return `<tr><td class="product-cell"><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.code||'Sem código')}</small></td><td>${number(p.purchased)}</td><td>${number(p.sold)}</td><td><span class="stock-pill ${stockClass}">${number(p.stock)}</span></td><td>${money(p.avgCost)}</td><td>${money(p.price)}</td><td class="profit-positive">${money(p.price-p.avgCost)} <small>(${margin.toFixed(1).replace('.',',')}%)</small></td><td><div class="row-actions"><button class="mini-btn" data-edit="${p.id}">Editar</button></div></td></tr>`}).join(''):'<tr><td colspan="8" class="empty-cell">Nenhum produto encontrado.</td></tr>';document.querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>editProduct(b.dataset.edit)))}
function val(id){const v=$(id)?.value;if(v===undefined||v==='')return null;const n=Number(v);return Number.isFinite(n)?n:null}
$('productSearch').addEventListener('input',renderProducts);['stockQtyMin','stockQtyMax','stockCostMin','stockCostMax','stockSort'].forEach(id=>$(id).addEventListener('input',renderProducts));$('clearStockFilters').addEventListener('click',()=>{['productSearch','stockQtyMin','stockQtyMax','stockCostMin','stockCostMax'].forEach(id=>$(id).value='');$('stockSort').value='name-asc';renderProducts()});
function filteredMovements(type){const isPurchase=type==='purchase';const list=isPurchase?state.purchases:state.sales;const prefix=isPurchase?'purchase':'sale';const from=$(prefix+'From').value,to=$(prefix+'To').value,minQty=val(prefix+'QtyMin'),maxQty=val(prefix+'QtyMax'),minValue=val(prefix+'ValueMin'),maxValue=val(prefix+'ValueMax');return list.filter(m=>{const qty=(m.lines||[]).reduce((s,l)=>s+Number(l.qty||0),0),amount=Number(isPurchase?m.total:m.revenue||0);return (!from||m.date>=from)&&(!to||m.date<=to)&&(minQty===null||qty>=minQty)&&(maxQty===null||qty<=maxQty)&&(minValue===null||amount>=minValue)&&(maxValue===null||amount<=maxValue)})}
function renderHistories(){const purchases=filteredMovements('purchase').slice().reverse();$('purchasesHistory').innerHTML=purchases.length?purchases.map(p=>`<tr><td>${fmtDate(p.date)}</td><td>${(p.lines||[]).length} produto(s)</td><td>${number((p.lines||[]).reduce((s,l)=>s+l.qty,0))}</td><td><strong>${money(p.total)}</strong></td><td><button class="mini-btn" data-detail="purchase" data-id="${p.id}">Detalhes</button></td></tr>`).join(''):'<tr><td colspan="5" class="empty-cell">Nenhuma compra encontrada.</td></tr>';
 const sales=filteredMovements('sale').slice().reverse();$('salesHistory').innerHTML=sales.length?sales.map(s=>`<tr><td>${fmtDate(s.date)}</td><td>${(s.lines||[]).length} produto(s)</td><td>${number((s.lines||[]).reduce((a,l)=>a+l.qty,0))}</td><td><strong>${money(s.revenue)}</strong></td><td class="profit-positive">${money((s.revenue||0)-(s.cost||0))}</td><td><button class="mini-btn" data-detail="sale" data-id="${s.id}">Detalhes</button></td></tr>`).join(''):'<tr><td colspan="6" class="empty-cell">Nenhuma venda encontrada.</td></tr>';
 document.querySelectorAll('[data-detail]').forEach(b=>b.addEventListener('click',()=>showMovementDetails(b.dataset.detail,b.dataset.id)))}
['purchase','sale'].forEach(prefix=>{['From','To','QtyMin','QtyMax','ValueMin','ValueMax'].forEach(suffix=>$(prefix+suffix).addEventListener('input',renderHistories));$('clear'+(prefix==='purchase'?'Purchase':'Sale')+'Filters').addEventListener('click',()=>{['From','To','QtyMin','QtyMax','ValueMin','ValueMax'].forEach(suffix=>$(prefix+suffix).value='');renderHistories()})});
function showMovementDetails(type,id){const isPurchase=type==='purchase';const m=(isPurchase?state.purchases:state.sales).find(x=>x.id===id);if(!m)return;const lines=m.lines||[];$('movementType').textContent=isPurchase?'DETALHAMENTO DA COMPRA':'DETALHAMENTO DA VENDA';$('movementTitle').textContent=`${isPurchase?'Compra':'Venda'} · ${fmtDate(m.date)}`;const rows=lines.map(l=>{const p=productById(l.id);const unit=Number(l.price||0),qty=Number(l.qty||0),lineTotal=Number(l.total??l.revenue??(unit*qty));const costUnit=Number(l.costUnit??p?.avgCost??0),costTotal=Number(l.cost??(costUnit*qty)),profit=lineTotal-costTotal;return `<tr><td><strong>${escapeHtml(l.name||p?.name||'Produto removido')}</strong><small>${escapeHtml(p?.code||'')}</small></td><td>${number(qty)}</td><td>${money(unit)}</td><td>${money(lineTotal)}</td>${isPurchase?'':`<td>${money(costUnit)}</td><td>${money(costTotal)}</td><td class="${profit>=0?'profit-positive':'negative-value'}">${money(profit)}</td>`}</tr>`}).join('');const qty=lines.reduce((s,l)=>s+Number(l.qty||0),0);const total=isPurchase?Number(m.total||0):Number(m.revenue||0);const cost=Number(m.cost||0);$('movementDetails').innerHTML=`<div class="movement-meta"><span>Data<strong>${fmtDate(m.date)}</strong></span><span>Produtos<strong>${number(lines.length)}</strong></span><span>Unidades<strong>${number(qty)}</strong></span></div><div class="table-wrap"><table><thead><tr><th>Produto</th><th>Qtd.</th><th>${isPurchase?'Custo unit.':'Preço unit.'}</th><th>${isPurchase?'Subtotal':'Faturamento'}</th>${isPurchase?'':'<th>Custo unit.</th><th>Custo total</th><th>Lucro</th>'}</tr></thead><tbody>${rows}</tbody></table></div><div class="movement-total"><div><span>${isPurchase?'Total da compra':'Faturamento'}</span><strong>${money(total)}</strong></div>${isPurchase?'':`<div><span>Custo dos produtos</span><strong>${money(cost)}</strong></div><div class="profit-positive"><span>Lucro bruto</span><strong>${money(total-cost)}</strong></div>`}</div>`;$('movementDialog').showModal()}
$('closeMovementDialog').addEventListener('click',()=>$('movementDialog').close());
function renderReports(){const t=totals();$('reportPurchases').textContent=money(t.invested);$('reportSales').textContent=money(t.revenue);$('reportProfit').textContent=money(t.profit);$('reportReturn').textContent=`${t.returnRate.toFixed(1).replace('.',',')}%`;$('profitTable').innerHTML=state.products.filter(p=>p.sold>0).map(p=>{const revenue=p.salesRevenue||0,cost=p.salesCost||0,profit=revenue-cost,margin=revenue?profit/revenue*100:0;return `<tr><td class="product-cell"><strong>${escapeHtml(p.name)}</strong></td><td>${number(p.sold)}</td><td>${money(revenue)}</td><td>${money(cost)}</td><td class="profit-positive">${money(profit)}</td><td>${margin.toFixed(1).replace('.',',')}%</td></tr>`}).join('')||'<tr><td colspan="6" class="empty-cell">Ainda não há vendas.</td></tr>'}
function renderDashboardOptions(){const selected=new Set(Array.isArray(state.dashboardWidgets)?state.dashboardWidgets:DEFAULT_DASHBOARD_WIDGETS);$('dashboardOptions').innerHTML=DASHBOARD_WIDGETS.map(w=>`<label class="dashboard-option"><input type="checkbox" name="dashboardWidget" value="${w.id}" ${selected.has(w.id)?'checked':''}><span class="dashboard-option-icon">${w.icon}</span><span class="dashboard-option-copy"><strong>${w.title}</strong><small>${w.help}</small></span><span class="dashboard-option-check">✓</span></label>`).join('')}
$('editDashboardBtn').addEventListener('click',()=>{renderDashboardOptions();$('dashboardDialog').showModal()});
$('closeDashboardDialog').addEventListener('click',()=>$('dashboardDialog').close());
$('cancelDashboard').addEventListener('click',()=>$('dashboardDialog').close());
$('restoreDashboardDefaults').addEventListener('click',()=>{document.querySelectorAll('input[name="dashboardWidget"]').forEach(input=>input.checked=DEFAULT_DASHBOARD_WIDGETS.includes(input.value));toast('Indicadores padrão selecionados. Clique em Salvar painel para aplicar.')});
$('dashboardForm').addEventListener('submit',e=>{e.preventDefault();state.dashboardWidgets=[...document.querySelectorAll('input[name="dashboardWidget"]:checked')].map(input=>input.value);$('dashboardDialog').close();saveState();toast('Dashboard personalizado com sucesso.')});

function openProductDialog(product=null){$('productForm').reset();$('editProductId').value=product?.id||'';$('productDialogTitle').textContent=product?'Editar produto':'Novo produto';$('productName').value=product?.name||'';$('productCode').value=product?.code||'';$('productPrice').value=product?.price??'';$('productDialog').showModal()}
function editProduct(id){const p=productById(id);if(p)openProductDialog(p)}
$('addProductBtn').addEventListener('click',()=>openProductDialog());$('closeProductDialog').addEventListener('click',()=>$('productDialog').close());$('cancelProduct').addEventListener('click',()=>$('productDialog').close());
$('productForm').addEventListener('submit',e=>{e.preventDefault();const id=$('editProductId').value;const name=$('productName').value.trim();const code=$('productCode').value.trim();const price=Number($('productPrice').value);if(!name||price<=0)return toast('Informe nome e preço de venda válido.');if(id){const p=productById(id);p.name=name;p.code=code;p.price=price}else{state.products.push({id:uid(),name,code,price,purchased:0,sold:0,stock:0,avgCost:0,salesRevenue:0,salesCost:0})}$('productDialog').close();saveState();toast(id?'Produto atualizado.':'Produto cadastrado.')});
function lineMarkup(type){const products=state.products;const options=products.map(p=>`<option value="${p.id}">${escapeHtml(p.name)} — estoque: ${p.stock}</option>`).join('');return `<div class="line-item" data-line><div class="field"><label>Produto</label><select class="line-product"><option value="">Selecione um produto</option>${options}<option value="__new">＋ Cadastrar produto</option></select></div><div class="field"><label>Quantidade</label><input class="line-qty" type="number" min="1" step="1" value="1"></div><div class="field"><label>${type==='purchase'?'Custo unit. (R$)':'Preço unit. (R$)'}</label><input class="line-price" type="number" min="0.01" step="0.01" placeholder="0,00"></div><button class="remove-line" type="button" title="Remover">×</button></div>`}
function bindLine(line,type){line.querySelector('.remove-line').addEventListener('click',()=>{line.remove();if(!$(type==='purchase'?'purchaseLines':'saleLines').children.length)addLine(type);updateFormTotals(type)});line.querySelector('.line-product').addEventListener('change',e=>{const id=e.target.value;if(id==='__new'){openProductDialog();e.target.value='';return}const p=productById(id);if(p){line.querySelector('.line-price').value=type==='purchase'?'':p.price;updateFormTotals(type)}});line.querySelectorAll('input').forEach(i=>i.addEventListener('input',()=>updateFormTotals(type)))}
function addLine(type){const container=$(type==='purchase'?'purchaseLines':'saleLines');const wrapper=document.createElement('div');wrapper.innerHTML=lineMarkup(type);const line=wrapper.firstElementChild;container.appendChild(line);bindLine(line,type);updateFormTotals(type)}
function addPurchaseLine(){addLine('purchase')}function addSaleLine(){addLine('sale')}
$('addPurchaseLine').addEventListener('click',addPurchaseLine);$('addSaleLine').addEventListener('click',addSaleLine);
function refreshLineSelects(){['purchase','sale'].forEach(type=>{const container=$(type==='purchase'?'purchaseLines':'saleLines');[...container.querySelectorAll('.line-product')].forEach(select=>{const selected=select.value;select.innerHTML='<option value="">Selecione um produto</option>'+state.products.map(p=>`<option value="${p.id}">${escapeHtml(p.name)} — estoque: ${p.stock}</option>`).join('')+'<option value="__new">＋ Cadastrar produto</option>';select.value=selected})})}
function getLines(type){const container=$(type==='purchase'?'purchaseLines':'saleLines');return [...container.querySelectorAll('[data-line]')].map(line=>({id:line.querySelector('.line-product').value,qty:Number(line.querySelector('.line-qty').value),price:Number(line.querySelector('.line-price').value)})).filter(l=>l.id&&l.id!=='__new'&&l.qty>0&&l.price>0)}
function updateFormTotals(type){const lines=getLines(type);const total=lines.reduce((s,l)=>s+l.qty*l.price,0);if(type==='purchase')$('purchaseTotal').textContent=money(total);else{const cost=lines.reduce((s,l)=>s+l.qty*(productById(l.id)?.avgCost||0),0);$('saleRevenue').textContent=money(total);$('saleCost').textContent=money(cost);$('saleProfit').textContent=money(total-cost)}}
$('savePurchase').addEventListener('click',()=>{const lines=getLines('purchase');if(!lines.length)return toast('Adicione pelo menos um produto com quantidade e custo.');for(const l of lines)if(!productById(l.id))return toast('Um dos produtos não foi encontrado.');const date=$('purchaseDate').value||today();let total=0;const savedLines=[];for(const l of lines){const p=productById(l.id);const lineTotal=l.qty*l.price;const newQty=p.purchased+l.qty;p.avgCost=newQty?((p.avgCost*p.purchased)+lineTotal)/newQty:l.price;p.purchased=newQty;p.stock+=l.qty;total+=lineTotal;savedLines.push({...l,name:p.name,total:lineTotal})}state.purchases.push({id:uid(),date,createdAt:new Date().toISOString(),lines:savedLines,total});$('purchaseLines').innerHTML='';addPurchaseLine();saveState();toast('Compra registrada e estoque atualizado.')});
$('saveSale').addEventListener('click',()=>{const lines=getLines('sale');if(!lines.length)return toast('Adicione pelo menos um produto com quantidade e preço.');const aggregate={};for(const l of lines)aggregate[l.id]=(aggregate[l.id]||0)+l.qty;for(const [id,qty] of Object.entries(aggregate)){const p=productById(id);if(!p)return toast('Um dos produtos não foi encontrado.');if(qty>p.stock)return toast(`Estoque insuficiente para ${p.name}. Disponível: ${p.stock}.`)}const date=$('saleDate').value||today();let revenue=0,cost=0;const savedLines=lines.map(l=>{const p=productById(l.id);const lineRevenue=l.qty*l.price,lineCost=l.qty*p.avgCost;p.stock-=l.qty;p.sold+=l.qty;p.salesRevenue=(p.salesRevenue||0)+lineRevenue;p.salesCost=(p.salesCost||0)+lineCost;revenue+=lineRevenue;cost+=lineCost;return {...l,name:p.name,costUnit:p.avgCost,revenue:lineRevenue,cost:lineCost}});state.sales.push({id:uid(),date,createdAt:new Date().toISOString(),lines:savedLines,revenue,cost});$('saleLines').innerHTML='';addSaleLine();saveState();toast('Venda registrada e estoque atualizado.')});
$('exportCsv').addEventListener('click',()=>{if(!state.products.length)return toast('Não há produtos para exportar.');const rows=[['Produto','Código','Comprado','Vendido','Estoque','Custo médio','Valor em estoque','Preço venda','Lucro unitário'],...state.products.map(p=>[p.name,p.code,p.purchased,p.sold,p.stock,p.avgCost.toFixed(2),(p.stock*p.avgCost).toFixed(2),p.price.toFixed(2),(p.price-p.avgCost).toFixed(2)])];const csv='\ufeff'+rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='relatorio-produtos-cacau-show.csv';a.click();URL.revokeObjectURL(url);toast('Relatório exportado.')});
addPurchaseLine();addSaleLine();renderAll();
