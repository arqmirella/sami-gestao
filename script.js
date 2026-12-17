/* ======================================================================
   CONFIGURAÇÃO — cole aqui os dois valores do seu projeto Supabase
   (Project Settings → API, na sua conta Supabase)
   ====================================================================== */
const SUPABASE_URL = "https://kyawrtkhgheqjgofjnti.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_-hD_wTqLCMlLQct3DBTFZw_UvIvLHap";

/* Opcional — cole aqui o e-mail da agenda do Google que você quer mostrar
   na tela Início (veja o passo a passo que te mandei pra pegar esse endereço).
   Deixe em branco ("") se não quiser usar isso. */
let GOOGLE_CALENDAR_EMAIL = "samiarquitetura@gmail.com";

/* Com quantos dias de antecedência avisar que uma tarefa está perto do prazo
   (além do aviso de "já venceu"). Mude esse número quando quiser. */
let DIAS_ALERTA_PRAZO = 3;

/* Com quantos dias de antecedência destacar um aniversário chegando (de
   cliente ou da equipe) como "em breve" na tela Início. */
let DIAS_ALERTA_ANIVERSARIO = 15;

/* Por quantos dias uma tarefa concluída continua aparecendo na coluna
   "Concluída" do kanban. Depois disso ela some da tela (mas continua
   guardada no banco e contando no relatório de produtividade). */
let DIAS_MOSTRAR_CONCLUIDAS = 30;
/* ====================================================================== */

let sb;
let mesRef = new Date();
let charts = {};

/* Carrega o Chart.js só na primeira vez que alguma tela com gráfico é aberta
   (Financeiro ou Equipe) — nas outras telas o sistema abre mais rápido
   por não precisar baixar essa biblioteca à toa. */
let _chartJsPromise = null;
function ensureChartJs(){
  if(window.Chart) return Promise.resolve();
  if(_chartJsPromise) return _chartJsPromise;
  _chartJsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js';
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
  return _chartJsPromise;
}

function esc(s){ return (s==null?'':String(s)).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtMoeda(v){ return Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}); }
// 4.14 — padrão de telefone no sistema: (11) 99266-2826 / (11) 3266-2826.
function formatarTelefoneBR(valor){
  const d = String(valor||'').replace(/\D/g,'').slice(0,11);
  if(d.length <= 2) return d.length ? `(${d}` : '';
  if(d.length <= 6) return `(${d.slice(0,2)}) ${d.slice(2)}`;
  if(d.length <= 10) return `(${d.slice(0,2)}) ${d.slice(2,6)}-${d.slice(6)}`;
  return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`;
}
function mascaraTelefone(el){ el.value = formatarTelefoneBR(el.value); }

/* Verifica se uma operação do Supabase deu erro; se deu, avisa na tela e retorna true. */
function checarErro(resultado, contexto){
  if(resultado && resultado.error){
    console.error(contexto, resultado.error);
    alert('Não consegui salvar (' + contexto + '):\n' + resultado.error.message);
    return true;
  }
  return false;
}

/* 1.5 — a data de fim não pode ser anterior à data de início. */
function fimAntesDoInicio(inicio, fim){
  return !!(inicio && fim && fim < inicio);
}

/* 1.1 — prazo efetivo único da tarefa: prazo próprio, senão a data de fim
   da etapa dela. Mesma regra no Início, no Dashboard e na visão global,
   para as três telas mostrarem as mesmas tarefas atrasadas. */
function aplicarPrazoEfetivo(tarefas, mapaEtapaPrazo){
  (tarefas||[]).forEach(t => {
    if(!t.prazo && t.etapa_id && mapaEtapaPrazo && mapaEtapaPrazo.get(t.etapa_id)){
      t.prazo = mapaEtapaPrazo.get(t.etapa_id);
      t.prazo_herdado = true;
    }
  });
}

/* Exclusão padronizada: pede confirmação, avisa se der erro e recarrega a tela.
   Devolve true se realmente excluiu. */
async function excluirComConfirmacao(tabela, id, oQueEh, aoTerminar){
  if(!confirm(`Excluir ${oQueEh}? Essa ação não pode ser desfeita.`)) return false;
  const resultado = await sb.from(tabela).delete().eq('id', id);
  if(checarErro(resultado, `excluir ${oQueEh}`)) return false;
  if(typeof aoTerminar === 'function') aoTerminar();
  return true;
}
/* Lê um valor em R$ digitado do jeito brasileiro: "1.500,00" ou "1500,00" ou "1500.00" ou "1500" */
function parseValorBR(texto){
  if(!texto) return NaN;
  let limpo = texto.trim();
  if(limpo.includes(',')){
    limpo = limpo.replace(/\./g, '').replace(',', '.');
  }
  return Number(limpo);
}
function fmtDataBR(d){ return new Date(d+'T00:00:00').toLocaleDateString('pt-BR'); }

/* Converte uma data pra "AAAA-MM-DD" usando o calendário local.
   Não usar toISOString() pra isso: ele converte pra UTC e, no Brasil (UTC-3),
   devolve o dia anterior quando é fim de tarde/noite. */
function dataLocalISO(data){
  const d = data || new Date();
  const mes = String(d.getMonth()+1).padStart(2,'0');
  const dia = String(d.getDate()).padStart(2,'0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/* ================= DOCUMENTOS PADRONIZADOS =================
   Todo documento gerado (recibo, termos, atas, relatórios...) sai na mesma folha:
   logo e dados do escritório no topo, título em terracota, rodapé com nome do documento.
   Os dados vêm de Configurações > Dados do escritório (tabela config_sistema). */
function dataExtensoDocumento(d){
  const x = d || new Date();
  return `${String(x.getDate()).padStart(2,'0')} de ${MESES[x.getMonth()].toLowerCase()} de ${x.getFullYear()}`;
}
function cidadeDocumento(){
  return (configSistema && configSistema.cidade_padrao) || 'Jundiaí';
}

const CSS_DOCUMENTO = `
@page{size:A4;margin:16mm 18mm 24mm;}
*{box-sizing:border-box;}
body{margin:0;background:#fff;color:#2d2823;font-family:Inter,Arial,sans-serif;font-size:14px;line-height:1.75;}
.folha{max-width:780px;min-height:1000px;margin:0 auto;padding:44px 48px 48px;display:flex;flex-direction:column;}
.timbre{width:100%;border-collapse:collapse;border-bottom:1.5px solid #211C18;}
.timbre td{padding:0 0 12px;vertical-align:bottom;}
.timbre img{height:56px;max-width:220px;object-fit:contain;display:block;}
.timbre .dados{text-align:right;font-family:'IBM Plex Mono',Consolas,monospace;font-size:10px;line-height:1.55;color:#5C554C;}
h1{font-family:'Space Grotesk',Arial,sans-serif;font-size:26px;font-weight:600;color:#AC7455;margin:30px 0 10px;line-height:1.25;}
h2{font-family:'IBM Plex Mono',Consolas,monospace;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#211C18;margin:28px 0 8px;}
p{margin:0 0 12px;}
table{width:100%;border-collapse:collapse;}
td{padding:5px 0;vertical-align:top;border-bottom:.5px solid #E3DACD;}
.assinatura{margin:70px auto 0;width:62%;border-top:.8px solid #211C18;padding-top:6px;text-align:center;font-size:12px;line-height:1.45;color:#5C554C;}
.rodape{width:100%;margin-top:44px;border-collapse:collapse;border-top:.8px solid #E3DACD;}
.rodape td{border:none;padding:7px 0 0;font-family:'IBM Plex Mono',Consolas,monospace;font-size:9px;color:#8a8176;}
.rodape td:first-child{width:72%;}
.rodape td:last-child{text-align:right;white-space:nowrap;}
a{color:#926348;}
@media print{
  .folha{padding:0 0 14mm;max-width:none;}
  .rodape{position:fixed;left:0;right:0;bottom:0;margin:0;background:#fff;}
  h2{break-after:avoid;}
}
.assinatura,.assinaturas,.linha-assinatura{break-inside:avoid;}
@page{@bottom-right{content:"Página " counter(page) " de " counter(pages);font-family:'IBM Plex Mono',monospace;font-size:8px;color:#8a8176;}}
`;

function timbreDocumentoHTML(){
  const c = configSistema || {};
  const logo = c.escritorio_logo_url || new URL('logo-sami.png', window.location.href).href;
  const nome = c.nome_escritorio || 'SAMI Arquitetura';
  const linhas = [
    `${esc(cidadeDocumento())}, ${dataExtensoDocumento()}`,
    esc(nome),
    c.escritorio_endereco ? esc(c.escritorio_endereco) : '',
    [c.escritorio_telefone, c.escritorio_email, c.escritorio_site].filter(Boolean).map(esc).join(' · '),
  ].filter(Boolean);
  return `<table class="timbre"><tr>
    <td><img src="${esc(logo)}" alt="${esc(nome)}" /></td>
    <td class="dados">${linhas.join('<br>')}</td>
  </tr></table>`;
}
function rodapeDocumentoHTML(nomeDoc){
  const nome = (configSistema && configSistema.nome_escritorio) || 'SAMI Arquitetura';
  return `<table class="rodape"><tr>
    <td>${esc(nome)}${nomeDoc ? ` · ${esc(nomeDoc)}` : ''}</td>
    <td>Gerado em ${new Date().toLocaleDateString('pt-BR')}</td>
  </tr></table>`;
}
/* Linha de assinatura do escritório (nome e quem assina, como está nas configurações; sem CNPJ, que o escritório ainda não tem) */
function assinaturaEscritorioHTML(){
  const c = configSistema || {};
  const quem = String(c.escritorio_responsaveis || '').split('\n').map(x => x.trim()).filter(Boolean);
  return `<div class="assinatura">${esc(c.nome_escritorio || 'SAMI Arquitetura')}${quem.length ? `<br>${quem.map(esc).join(' · ')}` : ''}</div>`;
}
/* Monta a página completa de um documento. `tituloJanela` já vem pronto (com esc);
   `css` são regras específicas do documento, aplicadas depois das padrão. */
function docHTML(tituloJanela, corpo, css){
  const nomeDoc = String(tituloJanela).split(' — ')[0];
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8" />
<title>${tituloJanela}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS_DOCUMENTO}${css || ''}</style></head>
<body><div class="folha">
${timbreDocumentoHTML()}
${corpo}
${rodapeDocumentoHTML(nomeDoc)}
</div></body></html>`;
}
function toggleForm(id, show){
  const f = document.getElementById(id);
  if(show===undefined) f.classList.toggle('hidden');
  else f.classList.toggle('hidden', !show);
}

/* Menu "⋯" do projeto: fecha ao clicar fora */
document.addEventListener('click', e => {
  const menu = document.getElementById('pdMenu');
  if(menu && menu.open && !menu.contains(e.target)) menu.open = false;
});

/* ---------------- INIT / AUTH ---------------- */
window.addEventListener('DOMContentLoaded', () => {
  if(SUPABASE_URL.startsWith('COLE_AQUI') || SUPABASE_ANON_KEY.startsWith('COLE_AQUI')){
    document.getElementById('configWarning').classList.remove('hidden');
    return;
  }
  sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  document.getElementById('formLogin').addEventListener('submit', handleLogin);
  checkSession();
  setInterval(atualizarRelogio, 30000);
});

async function checkSession(){
  const { data:{ session } } = await sb.auth.getSession();
  if(session) showApp(); else showLogin();
}

async function handleLogin(e){
  e.preventDefault();
  const email = document.getElementById('loginEmail').value;
  const senha = document.getElementById('loginSenha').value;
  const erroEl = document.getElementById('loginErro');
  erroEl.textContent = '';
  erroEl.style.color = '';
  const { error } = await sb.auth.signInWithPassword({ email, password: senha });
  if(error){ erroEl.textContent = 'E-mail ou senha incorretos.'; return; }
  showApp();
}

// 4.12 — mostrar/ocultar a senha no login.
function alternarMostrarSenhaLogin(btn){
  const el = document.getElementById('loginSenha');
  const mostrar = el.type === 'password';
  el.type = mostrar ? 'text' : 'password';
  if(btn){ btn.textContent = mostrar ? '🙈' : '👁'; btn.title = mostrar ? 'Ocultar senha' : 'Mostrar senha'; }
}

// 4.12 — enviar link de redefinição de senha para o e-mail digitado.
async function esqueciSenha(){
  const erroEl = document.getElementById('loginErro');
  const email = document.getElementById('loginEmail').value.trim();
  if(!email){ erroEl.style.color = ''; erroEl.textContent = 'Digite seu e-mail acima para receber o link.'; return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + window.location.pathname });
  if(error){ erroEl.style.color = ''; erroEl.textContent = 'Não consegui enviar o link. Confira o e-mail e tente de novo.'; return; }
  erroEl.style.color = 'var(--sage)';
  erroEl.textContent = `Enviamos um link para redefinir a senha para ${email}.`;
}

async function handleLogout(){
  await sb.auth.signOut();
  showLogin();
}

async function showApp(){
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('appScreen').style.display = 'flex';
  await carregarConfigSistema();
  navigate('inicio');
  // Cria as tarefas das rotinas que estão na hora (silencioso, não trava a tela)
  gerarTarefasRecorrentes().catch(e => console.warn('rotinas:', e));
  gerarDespesasFixas().catch(e => console.warn('despesas fixas:', e));
  // Atualiza o aviso de cronômetro rodando periodicamente, mesmo sem trocar de tela
  // (pega o tempo passando e cronômetros que outra pessoa da equipe tenha iniciado)
  if(!window._intervaloCronometrosGlobais){
    window._intervaloCronometrosGlobais = setInterval(() => {
      if(document.getElementById('appScreen').style.display !== 'none') carregarCronometrosGlobais();
    }, 30000);
  }
}
function showLogin(){
  document.getElementById('appScreen').style.display = 'none';
  document.getElementById('loginScreen').classList.remove('hidden');
}

/* ---------------- NAVEGAÇÃO ---------------- */
const VIEWS = ['inicio','projetos','projeto-detalhe','clientes','cliente-detalhe','propostas','proposta-detalhe','reunioes','conteudo','financeiro','fornecedores','equipe','config'];
function navigate(view, opts){
  opts = opts || {};
  carregarCronometrosGlobais(); // reforça o aviso de cronômetro rodando a cada troca de tela
  VIEWS.forEach(v => document.getElementById('view-'+v).classList.toggle('hidden', v!==view));
  document.querySelectorAll('.navbtn').forEach(b => b.classList.toggle('active', b.dataset.view===view));

  // "projeto-detalhe" e "cliente-detalhe" mantêm o módulo pai marcado no menu
  const viewMenu = view==='projeto-detalhe' ? 'projetos' : view==='cliente-detalhe' ? 'clientes' : view==='proposta-detalhe' ? 'propostas' : view;
  document.querySelectorAll('.navbtn-pai').forEach(b => b.classList.toggle('on', b.dataset.view===viewMenu));
  document.querySelectorAll('.nav-sub').forEach(el => el.classList.toggle('aberto', el.dataset.sub===viewMenu));

  const subabaPadrao = { projetos:'dashboard', conteudo:'planner', financeiro:'visao' };
  const subaba = opts.subaba || subabaPadrao[view];

  if(view==='inicio') loadInicio();
  if(view==='projetos') trocarAbaProjetosModulo(subaba);
  if(view==='clientes') loadClientes();
  if(view==='propostas') loadPropostas();
  if(view==='reunioes') loadReunioes();
  if(view==='conteudo') trocarAbaConteudo(subaba);
  if(view==='financeiro') trocarAbaFinanceiro(subaba);
  if(view==='fornecedores') loadFornecedores();
  if(view==='equipe') loadEquipe();
  if(view==='config'){ loadConfiguracoes(); loadConfigPropostas(); loadModelosEtapasProposta(); loadModelosBonusProposta(); loadSocios(); loadChecklistConferenciaModelo(); }
  if(view==='projeto-detalhe' && opts.projetoId) loadProjetoDetalhe(opts.projetoId, opts.aba);
  if(view==='cliente-detalhe' && opts.clienteId) loadClienteDetalhe(opts.clienteId);
  if(view==='proposta-detalhe' && opts.propostaId) loadPropostaDetalhe(opts.propostaId);

  marcarSubmenuAtivo(viewMenu, subaba);
  const bottomAtual = (view==='projetos' && subaba==='tarefas') ? 'tarefas' : viewMenu;
  document.querySelectorAll('.mobile-bottombar button[data-bottom]').forEach(b => b.classList.toggle('on', b.dataset.bottom===bottomAtual));
  fecharMenuMobile();
  window.scrollTo(0, 0);
}

/* Destaca no menu lateral qual sub-aba está aberta */
function marcarSubmenuAtivo(view, subaba){
  document.querySelectorAll('.nav-sub').forEach(grupo => {
    const ehAtual = grupo.dataset.sub === view;
    grupo.querySelectorAll('.navbtn-sub').forEach(b => {
      b.classList.toggle('on', ehAtual && b.dataset.subaba === subaba);
    });
  });
}

function toggleMenuMobile(){
  const aberto = document.getElementById('sidebarAside').classList.toggle('open');
  document.getElementById('mobileOverlay').classList.toggle('open', aberto);
  document.body.classList.toggle('menu-aberto', aberto);
}
function fecharMenuMobile(){
  document.getElementById('sidebarAside')?.classList.remove('open');
  document.getElementById('mobileOverlay')?.classList.remove('open');
  document.body.classList.remove('menu-aberto');
}

function acaoRapida(view, formId){
  if(view==='projetos'){
    navigate('projetos', { subaba: 'dashboard' });
  } else if(view==='tarefas'){
    navigate('projetos', { subaba: 'tarefas' });
  } else {
    navigate(view);
  }
  setTimeout(() => toggleForm(formId, true), 150);
}

/* ---- Módulo Projetos: Dashboard (com lista de projetos) / Tarefas / Cronograma ---- */
function trocarAbaProjetosModulo(tab){
  marcarSubmenuAtivo('projetos', tab);
  document.querySelectorAll('.pj-tabcontent').forEach(el => el.classList.toggle('hidden', el.id !== 'pjtab-'+tab));
  if(tab==='dashboard'){ loadDashboardProjetos(); loadProjetos(); }
  if(tab==='tarefas') loadTarefas();
  if(tab==='cronograma') loadCronograma();
  if(tab==='orcamentos') loadOrcamentos();
}

async function loadDashboardProjetos(){
  const [{ data: projetos }, { data: tarefas, error: erroTarefas }, { data: respostasCliente }, { data: etapasDash }] = await Promise.all([
    sb.from('projetos').select('id,status').eq('is_modelo', false),
    sb.from('tarefas').select('id,titulo,status,prazo,etapa_id,projeto_id,projetos(nome)').eq('arquivada', false).order('prazo', { ascending: true }),
    sb.from('aprovacoes_cliente').select('id,titulo,status,data_resposta,projeto_id,projetos(nome)').neq('status','pendente').eq('visto_pela_equipe', false).order('data_resposta',{ascending:false}),
    sb.from('etapas').select('id,data_fim'),
  ]);

  // 1.1 — mesma regra de prazo da visão global: sem prazo próprio, vale o fim da etapa.
  aplicarPrazoEfetivo(tarefas, new Map((etapasDash||[]).map(e => [e.id, e.data_fim])));

  if(erroTarefas){
    console.error('tarefas (dashboard):', erroTarefas);
    alert('Não consegui carregar as tarefas no Dashboard:\n' + erroTarefas.message +
      '\n\nSe a mensagem falar de alguma coluna, é sinal de que falta rodar um SQL no Supabase.');
  }

  const totalProjetos = (projetos||[]).length;
  const emAndamento = (projetos||[]).filter(p => p.status==='em_andamento').length;
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const limiteAlerta = new Date(hoje); limiteAlerta.setDate(limiteAlerta.getDate() + DIAS_ALERTA_PRAZO);
  const atrasadas = (tarefas||[]).filter(t => t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') < hoje);
  const vencendoEmBreve = (tarefas||[]).filter(t => t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') >= hoje && new Date(t.prazo+'T00:00:00') <= limiteAlerta);
  const concluidas = (tarefas||[]).filter(t => t.status==='concluida');
  const pendentes = (tarefas||[]).filter(t => t.status==='pendente');

  const alertaEl = document.getElementById('alertaRespostasCliente');
  if((respostasCliente||[]).length > 0){
    alertaEl.classList.remove('hidden');
    alertaEl.innerHTML = `<p class="label mono" style="color:var(--terracotta);">${respostasCliente.length===1?'1 cliente respondeu uma aprovação':respostasCliente.length+' clientes responderam aprovações'} — ainda não vistas</p>
      <ul style="margin:6px 0 0;padding-left:18px;">
        ${respostasCliente.map(r => `<li><a href="#" onclick="navigate('projeto-detalhe',{projetoId:'${r.projeto_id}',aba:'aprovacoes'});return false;" style="color:var(--ink);">${esc(r.titulo)}</a> — ${esc(r.projetos?.nome||'')} · ${r.status==='aprovado'?'aprovado':'pediu ajuste'}</li>`).join('')}
      </ul>`;
  } else {
    alertaEl.classList.add('hidden');
  }

  document.getElementById('dashProjetosStats').innerHTML = `
    <div class="card"><p class="label">Projetos</p><p style="font-size:22px;font-weight:600;font-family:'Space Grotesk',sans-serif;">${totalProjetos}</p></div>
    <div class="card"><p class="label">Em andamento</p><p style="font-size:22px;font-weight:600;font-family:'Space Grotesk',sans-serif;color:var(--terracotta);">${emAndamento}</p></div>
    <div class="card"><p class="label">Vencendo em ${DIAS_ALERTA_PRAZO} dias</p><p style="font-size:22px;font-weight:600;font-family:'Space Grotesk',sans-serif;color:var(--clay);">${vencendoEmBreve.length}</p></div>
    <div class="card"><p class="label">Tarefas atrasadas</p><p style="font-size:22px;font-weight:600;font-family:'Space Grotesk',sans-serif;color:var(--alert);">${atrasadas.length}</p></div>
  `;

  const proximas = (tarefas||[]).filter(t => t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') >= hoje).slice(0,7);
  document.getElementById('dashProximasEntregas').innerHTML = proximas.length===0
    ? '<p class="muted" style="font-size:13px;">Nenhuma entrega prevista.</p>'
    : proximas.map(t => {
      const pertoDoPrazo = new Date(t.prazo+'T00:00:00') <= limiteAlerta;
      return `<div class="quicklink-item" style="cursor:pointer;" onclick="navigate('projeto-detalhe',{projetoId:'${t.projeto_id}'})">
        <span>${esc(t.titulo)} <span class="sub" style="color:var(--graphite);">· ${esc(t.projetos?.nome||'')}</span></span>
        <span class="badge ${pertoDoPrazo?'clay':'line'}">${fmtDataBR(t.prazo)}</span>
      </div>`;
    }).join('');

  document.getElementById('dashTarefasAtrasadas').innerHTML = atrasadas.length===0
    ? '<p class="muted" style="font-size:13px;">Nenhuma tarefa atrasada.</p>'
    : atrasadas.slice(0,7).map(t => `
      <div class="quicklink-item" style="cursor:pointer;" onclick="navigate('projeto-detalhe',{projetoId:'${t.projeto_id}'})">
        <span>${esc(t.titulo)} <span class="sub" style="color:var(--graphite);">· ${esc(t.projetos?.nome||'')}</span></span>
        <span class="badge alert">${fmtDataBR(t.prazo)}</span>
      </div>`).join('');

  const emAndamentoAgora = (tarefas||[]).filter(t => t.status==='em_andamento');
  document.getElementById('dashEmAndamento').innerHTML = emAndamentoAgora.length===0
    ? '<p class="muted" style="font-size:13px;">Nada em andamento agora.</p>'
    : emAndamentoAgora.slice(0,7).map(t => `
      <div class="quicklink-item" style="cursor:pointer;" onclick="navigate('projeto-detalhe',{projetoId:'${t.projeto_id}'})">
        <span>${esc(t.titulo)} <span class="sub" style="color:var(--graphite);">· ${esc(t.projetos?.nome||'')}</span></span>
      </div>`).join('');

  document.getElementById('dashRespostasCliente').innerHTML = (respostasCliente||[]).length===0
    ? '<p class="muted" style="font-size:13px;">Nenhuma resposta nova.</p>'
    : respostasCliente.map(r => `
      <div class="quicklink-item" style="cursor:pointer;" onclick="navigate('projeto-detalhe',{projetoId:'${r.projeto_id}',aba:'aprovacoes'})">
        <span>${esc(r.titulo)} <span class="sub" style="color:var(--graphite);">· ${esc(r.projetos?.nome||'')}</span></span>
        <span class="badge ${r.status==='aprovado'?'line':'alert'}">${r.status==='aprovado'?'Aprovado':'Pediu ajuste'}</span>
      </div>`).join('');
}

async function preencherSelectProjetos(...selectIds){
  const { data: projetos } = await sb.from('projetos').select('id,nome').order('nome');
  selectIds.forEach(id => {
    const el = document.getElementById(id);
    if(!el) return;
    const opcaoVazia = el.dataset.opcional === 'true' ? `<option value="">${esc(el.dataset.textoVazio || 'Sem projeto vinculado')}</option>` : '';
    el.innerHTML = opcaoVazia + (projetos||[]).map(p => `<option value="${p.id}">${esc(p.nome)}</option>`).join('');
  });
}

/* ================= INÍCIO ================= */
const DIAS_SEMANA = ["Domingo","Segunda-feira","Terça-feira","Quarta-feira","Quinta-feira","Sexta-feira","Sábado"];
const MESES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];

function atualizarRelogio(){
  const agora = new Date();
  const heroHora = document.getElementById('heroHora');
  if(!heroHora) return;
  const h = agora.getHours();
  const saudacao = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  document.getElementById('heroDia').textContent = saudacao;
  heroHora.textContent = agora.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  document.getElementById('heroData').textContent = `${DIAS_SEMANA[agora.getDay()].toLowerCase()}, ${agora.getDate()} de ${MESES[agora.getMonth()].toLowerCase()}`;
}

function chaveDia(d){ return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }

async function loadInicio(){
  atualizarRelogio();
  document.getElementById('cpProjeto').dataset.opcional = 'true';
  await preencherSelectProjetos('cpProjeto');

  const nomeSalvo = localStorage.getItem('sami_nome_recado');
  if(nomeSalvo) document.getElementById('rcAutor').value = nomeSalvo;

  const [{ data: compromissos }, { data: projetos }, { data: execucao }, { data: todasEtapasInicio }, { data: execEtapasInicio }, { data: linksRede }, { data: linksConhecimento }, { data: tarefasHoje, error: erroTarefas }, { data: recados }, { data: clientesAniv }, { data: equipeAniv }, { data: etapasPrazoInicio }] = await Promise.all([
    sb.from('compromissos').select('id, titulo, data_hora, local, projeto_id, projetos(nome)').order('data_hora', { ascending: true }),
    sb.from('projetos').select('id,nome,cliente,cliente_id,status,capa_url,clientes(nome_completo)').eq('status','em_andamento').eq('is_modelo', false).order('criado_em',{ascending:false}).limit(4),
    sb.from('v_projetos_execucao').select('projeto_id,percentual_execucao,total_tarefas'),
    sb.from('etapas').select('id,nome,ordem,projeto_id'),
    sb.from('v_etapas_execucao').select('etapa_id,percentual_execucao'),
    sb.from('links_rapidos').select('*').eq('categoria','rede_social').order('ordem'),
    sb.from('links_rapidos').select('*').eq('categoria','conhecimento').order('ordem'),
    sb.from('tarefas').select('id,titulo,status,prazo,etapa_id,projeto_id,projetos(nome)').neq('status','concluida').eq('arquivada', false).order('prazo',{ascending:true}),
    sb.from('mural_recados').select('id,autor_nome,texto,criado_em').order('criado_em',{ascending:false}).limit(20),
    sb.from('clientes').select('nome_completo,data_nascimento').not('data_nascimento','is',null),
    sb.from('equipe').select('nome,data_nascimento').eq('ativo',true).not('data_nascimento','is',null),
    sb.from('etapas').select('id,data_fim'),
  ]);

  if(erroTarefas){
    console.error('tarefas (inicio):', erroTarefas);
    alert('Não consegui carregar as tarefas na tela Início:\n' + erroTarefas.message +
      '\n\nSe a mensagem falar de alguma coluna, é sinal de que falta rodar um SQL no Supabase.');
  }

  // 1.1 — mesma regra de prazo da visão global: sem prazo próprio, vale o fim da etapa.
  aplicarPrazoEfetivo(tarefasHoje, new Map((etapasPrazoInicio||[]).map(e => [e.id, e.data_fim])));

  window._compromissos = compromissos || [];
  renderAniversarios(clientesAniv||[], equipeAniv||[]);
  renderCalendario();
  renderCompromissos();
  renderResumoProjetos(projetos||[], execucao||[], todasEtapasInicio||[], execEtapasInicio||[]);
  renderLinksRapidos(linksRede||[], linksConhecimento||[]);
  renderTarefasHoje(tarefasHoje||[]);
  renderTarefasEscritorio(tarefasHoje||[]);
  renderRecados(recados||[]);
  renderGoogleAgenda();
  await renderResumoEIndicadores(tarefasHoje||[], compromissos||[]);
  await renderCentralHoje(tarefasHoje||[], compromissos||[]);
}

/* Frase de resumo do dia + os quatro indicadores do topo da Início */
async function renderResumoEIndicadores(tarefas, compromissos){
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const hojeStr = dataLocalISO(hoje);
  const limite = new Date(hoje); limite.setDate(limite.getDate() + DIAS_ALERTA_PRAZO);
  const limiteStr = dataLocalISO(limite);
  const inicioMes = dataLocalISO(new Date(hoje.getFullYear(), hoje.getMonth(), 1));

  const [{ data: projetosAtivos }, { data: respostasCliente }, { data: parcelasMes }] = await Promise.all([
    sb.from('projetos').select('id').eq('status','em_andamento').eq('is_modelo', false),
    sb.from('aprovacoes_cliente').select('id').neq('status','pendente').eq('visto_pela_equipe', false),
    sb.from('financeiro_parcelas').select('valor').eq('status','pago').gte('vencimento', inicioMes),
  ]);

  const comPrazoHoje = tarefas.filter(t => t.prazo === hojeStr).length;
  const atrasadas = tarefas.filter(t => t.prazo && t.prazo < hojeStr).length;
  const vencendo = tarefas.filter(t => t.prazo && t.prazo >= hojeStr && t.prazo <= limiteStr).length;
  const compromissosHoje = (compromissos||[]).filter(c => dataLocalISO(new Date(c.data_hora)) === hojeStr);
  const respostas = (respostasCliente||[]).length;
  const recebidoMes = (parcelasMes||[]).reduce((s,p) => s + Number(p.valor||0), 0);

  // Monta a frase só com o que realmente existe hoje
  const partes = [];
  if(comPrazoHoje > 0) partes.push(`<b>${comPrazoHoje} tarefa${comPrazoHoje>1?'s':''}</b> com prazo`);
  if(compromissosHoje.length > 0){
    const primeiro = new Date(compromissosHoje[0].data_hora).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    partes.push(`<b>${compromissosHoje.length} compromisso${compromissosHoje.length>1?'s':''}</b>${compromissosHoje.length===1?` às ${primeiro}`:''}`);
  }
  if(respostas > 0) partes.push(`<b>${respostas} client${respostas>1?'es':'e'}</b> esperando retorno`);

  const elResumo = document.getElementById('heroResumo');
  elResumo.innerHTML = partes.length === 0
    ? 'Nenhum prazo nem compromisso pra hoje. Bom momento pra adiantar o que vem pela frente.'
    : 'Hoje você tem ' + (partes.length === 1 ? partes[0] : partes.slice(0,-1).join(', ') + ' e ' + partes[partes.length-1]) + '.';

  // 4.11 — valor recebido no mês: exato, mas oculto por padrão, com
  // botão para mostrar/ocultar (para foto do sistema não expor o valor).
  const mostrarRecebido = localStorage.getItem('sami_mostrar_recebido') === '1';
  document.getElementById('indicadoresInicio').innerHTML = `
    <div class="ind" onclick="navigate('projetos')">
      <span class="ind-num">${(projetosAtivos||[]).length}</span>
      <span class="ind-txt">projetos<br>em andamento</span>
    </div>
    <div class="ind destaque" onclick="navigate('projetos',{subaba:'tarefas'})">
      <span class="ind-num">${atrasadas}</span>
      <span class="ind-txt">tarefas<br>atrasadas</span>
    </div>
    <div class="ind atencao" onclick="navigate('projetos',{subaba:'tarefas'})">
      <span class="ind-num">${vencendo}</span>
      <span class="ind-txt">vencendo<br>em ${DIAS_ALERTA_PRAZO} dias</span>
    </div>
    <div class="ind ok" onclick="navigate('financeiro')">
      <span class="ind-num" id="valorRecebidoMes" data-valor="${fmtMoeda(recebidoMes)}">${mostrarRecebido ? fmtMoeda(recebidoMes) : 'R$ ••••••'}</span>
      <span class="ind-txt">recebido<br>neste mês</span>
      <button type="button" style="background:none;border:0;padding:0;margin-top:4px;font-size:16px;line-height:1;cursor:pointer;opacity:.65;" title="${mostrarRecebido ? 'Ocultar valor' : 'Mostrar valor'}" onclick="event.stopPropagation(); alternarMostrarRecebido()">👁</button>
    </div>`;
}

// 4.11 — mostrar/ocultar o valor recebido no mês, no Início.
function alternarMostrarRecebido(){
  const mostrar = localStorage.getItem('sami_mostrar_recebido') !== '1';
  localStorage.setItem('sami_mostrar_recebido', mostrar ? '1' : '0');
  const el = document.getElementById('valorRecebidoMes');
  if(el) el.textContent = mostrar ? el.dataset.valor : 'R$ ••••••';
  const btn = el?.parentElement?.querySelector('button');
  if(btn){ btn.textContent = '👁'; btn.title = mostrar ? 'Ocultar valor' : 'Mostrar valor'; }
  renderCentralHojeHTML();
}

/* ================= CENTRAL DE HOJE (faixa recolhível no Início) =================
   Junta, sem lançamento novo, o que já existe no sistema e pede ação:
   parcelas e contas vencidas/vencendo, respostas e aprovações de cliente,
   propostas sem resposta ou vencendo, tarefas atrasadas ou de hoje,
   compromissos de hoje/amanhã e etapas atrasadas ou prontas para concluir.
   Fica entre os indicadores e as colunas, sem alterar o layout do Início.
   Recolhida, ocupa só uma linha. Valor financeiro segue o olhinho do Início. */
let _centralHojeItens = [];
let _centralMensagens = {};
let _centralHojeAberta = localStorage.getItem('sami_central_hoje_aberta') === '1';
let _centralHojeTodos = false;
let _centralHojeCarregada = false;

function alternarCentralHoje(){
  _centralHojeAberta = !_centralHojeAberta;
  localStorage.setItem('sami_central_hoje_aberta', _centralHojeAberta ? '1' : '0');
  renderCentralHojeHTML();
}
function alternarTodosCentralHoje(){
  _centralHojeTodos = !_centralHojeTodos;
  renderCentralHojeHTML();
}
async function concluirTarefaCentral(id){
  const r = await sb.from('tarefas').update({
    status: 'concluida',
    concluida_em: new Date().toISOString(),
  }).eq('id', id);
  if(checarErro(r, 'concluir tarefa')) return;
  loadInicio();
}
function linkWhatsTelefone(telefone){
  const digitos = String(telefone || '').replace(/\D/g, '');
  if(digitos.length < 10) return null;
  return 'https://wa.me/' + (digitos.length <= 11 ? '55' + digitos : digitos);
}
/* Registra a mensagem pronta da Central e devolve o rótulo do botão:
   WhatsApp quando há telefone do cliente, copiar quando não há. */
function registrarMensagemCentral(chave, texto, telefone){
  _centralMensagens[chave] = { texto, telefone: telefone || null };
  return linkWhatsTelefone(telefone) ? 'WhatsApp' : 'Copiar mensagem';
}
function prepararMensagemCentral(chave){
  const mensagem = _centralMensagens[chave];
  if(!mensagem) return;
  const texto = typeof mensagem === 'string' ? mensagem : mensagem.texto;
  const link = typeof mensagem === 'string' ? null : linkWhatsTelefone(mensagem.telefone);
  if(link){
    window.open(`${link}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
    return;
  }
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(texto)
      .then(() => alert('Mensagem copiada. É só colar no WhatsApp, conferir e enviar.'))
      .catch(() => prompt('Copie a mensagem:', texto));
  } else {
    prompt('Copie a mensagem:', texto);
  }
}

function renderCentralHojeHTML(){
  const cont = document.getElementById('centralHoje');
  if(!cont || !_centralHojeCarregada) return;
  cont.classList.remove('hidden');

  const itens = _centralHojeItens || [];
  const urgentes = itens.filter(i => i.grupo === 0).length;
  const mostrarValor = localStorage.getItem('sami_mostrar_recebido') === '1';
  const visiveis = _centralHojeTodos ? itens : itens.slice(0, 8);

  const resumo = itens.length === 0
    ? 'Tudo em dia por aqui'
    : `${itens.length} ${itens.length === 1 ? 'item pedindo' : 'itens pedindo'} atenção`;

  cont.innerHTML = `
    <button type="button" class="central-hoje-topo" onclick="alternarCentralHoje()" aria-expanded="${_centralHojeAberta}">
      <span class="central-hoje-titulo">Central de hoje
        ${urgentes > 0 ? `<span class="central-hoje-urgentes">${urgentes} ${urgentes === 1 ? 'urgente' : 'urgentes'}</span>` : ''}
        <span class="central-hoje-resumo">${resumo}</span>
      </span>
      <span class="central-hoje-seta">${_centralHojeAberta ? 'recolher ↑' : 'abrir ↓'}</span>
    </button>
    ${_centralHojeAberta ? `
      <div class="central-hoje-lista">
        ${itens.length === 0
          ? '<div class="central-hoje-vazia"><b>Tudo em dia por aqui.</b> Nenhum prazo, cobrança ou cliente esperando retorno.</div>'
          : visiveis.map(i => `
            <div class="central-hoje-item">
              <div style="min-width:230px;flex:1;">
                <div class="central-hoje-tag ${i.grupo === 0 ? 'urgente' : ''}">${esc(i.tag)}</div>
                <div class="central-hoje-item-titulo">${esc(i.titulo)}</div>
                <div class="central-hoje-item-detalhe">${esc(i.detalhe)}${i.valor != null ? ` · ${mostrarValor ? fmtMoeda(i.valor) : 'R$ ••••••'}` : ''}</div>
              </div>
              <div class="central-hoje-acoes">${i.acoes || ''}</div>
            </div>`).join('')}
        ${itens.length > 8 ? `<button type="button" class="central-hoje-mais" onclick="alternarTodosCentralHoje()">${_centralHojeTodos ? 'mostrar menos' : `ver todos os ${itens.length} itens`}</button>` : ''}
      </div>` : ''}`;
}

async function renderCentralHoje(tarefas, compromissos){
  const cont = document.getElementById('centralHoje');
  if(!cont) return;

  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const hojeStr = dataLocalISO(hoje);
  const amanha = new Date(hoje); amanha.setDate(amanha.getDate() + 1);
  const amanhaStr = dataLocalISO(amanha);
  const limite = new Date(hoje); limite.setDate(limite.getDate() + 7);
  const limiteStr = dataLocalISO(limite);
  const diasEntre = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
  const btnAbrir = onclick => `<button type="button" class="central-hoje-btn" onclick="${onclick}">Abrir</button>`;
  const btnContorno = (rotulo, onclick) => `<button type="button" class="central-hoje-btn contorno" onclick="${onclick}">${rotulo}</button>`;

  const [
    { data: parcelas }, { data: despesas }, { data: aprovacoes },
    { data: propostas }, { data: etapas }, { data: execEtapas },
    { data: propostasLigadas }, { data: calculos }, { data: todasEtapas },
    { data: tarefasProjetos }, { data: registrosTempo },
  ] = await Promise.all([
    sb.from('financeiro_parcelas').select('id,descricao,valor,vencimento,status,projeto_id,projetos(nome,clientes(nome_completo,telefones))').neq('status','pago').lte('vencimento', limiteStr).order('vencimento'),
    sb.from('despesas').select('id,descricao,valor,vencimento,status').neq('status','pago').lte('vencimento', limiteStr).order('vencimento'),
    sb.from('aprovacoes_cliente').select('id,titulo,status,criado_em,data_resposta,visto_pela_equipe,projeto_id,projetos(nome,clientes(nome_completo,telefones))').order('criado_em', { ascending:false }),
    sb.from('propostas').select('id,titulo,status,lead_nome,lead_telefone,enviada_em,validade_dias,clientes(nome_completo,telefones)').in('status', ['enviada','vista']).order('enviada_em', { ascending:true }),
    sb.from('etapas').select('id,nome,status,data_fim,projeto_id,projetos(nome)').eq('status','em_andamento'),
    sb.from('v_etapas_execucao').select('etapa_id,percentual_execucao'),
    sb.from('propostas').select('id,projeto_id').not('projeto_id','is',null),
    sb.from('proposta_calculo').select('*'),
    sb.from('etapas').select('id,nome,projeto_id,projetos(nome)'),
    sb.from('tarefas').select('id,etapa_id,projeto_id'),
    sb.from('tarefas_tempo').select('tarefa_id,etapa_id,duracao_segundos').not('duracao_segundos','is',null),
  ]);

  const itens = [];
  _centralMensagens = {};

  // Financeiro — parcelas a receber
  (parcelas || []).slice(0, 5).forEach(p => {
    const nome = p.projetos?.clientes?.nome_completo || p.projetos?.nome || p.descricao || 'Parcela';
    const grupo = p.vencimento < hojeStr ? 0 : p.vencimento === hojeStr ? 1 : 2;
    const quando = p.vencimento < hojeStr
      ? `vencida há ${diasEntre(p.vencimento, hojeStr)} ${diasEntre(p.vencimento, hojeStr) === 1 ? 'dia' : 'dias'}`
      : p.vencimento === hojeStr ? 'vence hoje' : `vence em ${fmtDataBR(p.vencimento)}`;
    const chave = 'parcela-' + p.id;
    const primeiroNome = String(nome).trim().split(' ')[0];
    const rotuloMsg = registrarMensagemCentral(chave,
      `Olá, ${primeiroNome}. Passando para lembrar da parcela ${p.descricao || ''} do projeto ${p.projetos?.nome || ''}, no valor de ${fmtMoeda(p.valor)}, com vencimento em ${fmtDataBR(p.vencimento)}. Qualquer dúvida, me chama por aqui. Obrigada!`,
      p.projetos?.clientes?.telefones);
    itens.push({
      grupo, data: p.vencimento, tag: 'Financeiro',
      titulo: `Parcela ${quando}`,
      detalhe: `${nome}${p.descricao ? ' · ' + p.descricao : ''}`,
      valor: p.valor,
      acoes: btnContorno(rotuloMsg, `prepararMensagemCentral('${chave}')`) + btnAbrir(`navigate('financeiro',{subaba:'receber'})`),
    });
  });

  // Financeiro — contas a pagar
  (despesas || []).slice(0, 5).forEach(d => {
    const grupo = d.vencimento < hojeStr ? 0 : d.vencimento === hojeStr ? 1 : 2;
    const quando = d.vencimento < hojeStr
      ? `vencida há ${diasEntre(d.vencimento, hojeStr)} ${diasEntre(d.vencimento, hojeStr) === 1 ? 'dia' : 'dias'}`
      : d.vencimento === hojeStr ? 'vence hoje' : `vence em ${fmtDataBR(d.vencimento)}`;
    itens.push({
      grupo, data: d.vencimento, tag: 'Conta a pagar',
      titulo: `${d.descricao || 'Despesa'} ${quando}`,
      detalhe: 'Financeiro do escritório',
      valor: d.valor,
      acoes: btnAbrir(`navigate('financeiro',{subaba:'despesas'})`),
    });
  });

  // Clientes — resposta nova e aprovação esperando retorno há 3 dias ou mais
  (aprovacoes || []).forEach(a => {
    if(a.status !== 'pendente' && !a.visto_pela_equipe){
      itens.push({
        grupo: 0, data: (a.data_resposta || a.criado_em || hojeStr).slice(0,10), tag: 'Cliente · resposta nova',
        titulo: a.status === 'aprovado' ? `Cliente aprovou: ${a.titulo}` : `Cliente pediu ajuste: ${a.titulo}`,
        detalhe: a.projetos?.nome || 'Projeto',
        acoes: btnAbrir(`navigate('projeto-detalhe',{projetoId:'${a.projeto_id}',aba:'aprovacoes'})`),
      });
    } else if(a.status === 'pendente' && a.criado_em && diasEntre(a.criado_em.slice(0,10), hojeStr) >= 3){
      const dias = diasEntre(a.criado_em.slice(0,10), hojeStr);
      const nomeCliente = a.projetos?.clientes?.nome_completo || '';
      const primeiroNome = nomeCliente.trim().split(' ')[0];
      const chave = 'aprovacao-' + a.id;
      const rotuloMsg = registrarMensagemCentral(chave,
        `Olá${primeiroNome ? ', ' + primeiroNome : ''}. Passando para saber se você conseguiu ver ${a.titulo} do projeto ${a.projetos?.nome || ''} no seu link de acompanhamento. Se precisar de algum ajuste, me chama por aqui. Obrigada!`,
        a.projetos?.clientes?.telefones);
      itens.push({
        grupo: 2, data: a.criado_em.slice(0,10), tag: 'Cliente · aguardando',
        titulo: `Aprovação esperando retorno há ${dias} dias`,
        detalhe: `${a.titulo} · ${a.projetos?.nome || 'Projeto'}`,
        acoes: btnContorno(rotuloMsg, `prepararMensagemCentral('${chave}')`) + btnAbrir(`navigate('projeto-detalhe',{projetoId:'${a.projeto_id}',aba:'aprovacoes'})`),
      });
    }
  });

  // Propostas — expirada, vencendo em 7 dias ou sem resposta há 3 dias ou mais
  (propostas || []).forEach(p => {
    const nome = p.clientes?.nome_completo || p.lead_nome || 'Cliente';
    const expirada = propostaExpirada(p);
    const limiteValidade = p.enviada_em
      ? dataLocalISO(new Date(new Date(p.enviada_em).getTime() + (p.validade_dias || 30) * 86400000))
      : null;
    const diasSemResposta = p.enviada_em ? diasEntre(p.enviada_em.slice(0,10), hojeStr) : 0;
    let grupo = null, titulo = '', detalhe = '';
    if(expirada){
      grupo = 0; titulo = 'Proposta expirada'; detalhe = `${nome} · ${p.titulo} · validade encerrada`;
    } else if(limiteValidade && limiteValidade <= limiteStr){
      grupo = 2; titulo = 'Proposta vencendo'; detalhe = `${nome} · ${p.titulo} · validade até ${fmtDataBR(limiteValidade)}`;
    } else if(diasSemResposta >= 3){
      grupo = 2; titulo = `Proposta sem resposta há ${diasSemResposta} dias`;
      detalhe = `${nome} · ${p.titulo}${p.status === 'vista' ? ' · já foi vista' : ''}`;
    }
    if(grupo === null) return;
    const chave = 'proposta-' + p.id;
    const primeiroNome = String(nome).trim().split(' ')[0];
    const rotuloMsg = registrarMensagemCentral(chave,
      `Olá, ${primeiroNome}. Você conseguiu ver a proposta ${p.titulo}? Fico à disposição para ajustar o que precisar e tirar qualquer dúvida. Obrigada!`,
      p.clientes?.telefones || p.lead_telefone);
    itens.push({
      grupo, data: limiteValidade || hojeStr, tag: 'Proposta',
      titulo, detalhe,
      acoes: btnContorno(rotuloMsg, `prepararMensagemCentral('${chave}')`) + btnAbrir(`navigate('proposta-detalhe',{propostaId:'${p.id}'})`),
    });
  });

  // Tarefas — atrasadas e de hoje (prazo efetivo já aplicado no Início)
  const tarefasCentral = (tarefas || []).filter(t => t.prazo && t.prazo <= hojeStr);
  tarefasCentral.filter(t => t.prazo < hojeStr).slice(0, 5).forEach(t => {
    itens.push({
      grupo: 0, data: t.prazo, tag: 'Tarefa · atrasada',
      titulo: t.titulo,
      detalhe: `${t.projetos?.nome || 'Escritório'} · prazo ${fmtDataBR(t.prazo)}`,
      acoes: btnContorno('Marcar feita', `concluirTarefaCentral('${t.id}')`) +
        (t.projeto_id ? btnAbrir(`navigate('projeto-detalhe',{projetoId:'${t.projeto_id}',aba:'tarefas'})`) : ''),
    });
  });
  tarefasCentral.filter(t => t.prazo === hojeStr).slice(0, 5).forEach(t => {
    itens.push({
      grupo: 1, data: t.prazo, tag: 'Tarefa · vence hoje',
      titulo: t.titulo,
      detalhe: t.projetos?.nome || 'Escritório',
      acoes: btnContorno('Marcar feita', `concluirTarefaCentral('${t.id}')`) +
        (t.projeto_id ? btnAbrir(`navigate('projeto-detalhe',{projetoId:'${t.projeto_id}',aba:'tarefas'})`) : ''),
    });
  });

  // Compromissos — hoje e amanhã
  (compromissos || []).forEach(c => {
    const dia = dataLocalISO(new Date(c.data_hora));
    if(dia !== hojeStr && dia !== amanhaStr) return;
    const hora = new Date(c.data_hora).toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' });
    itens.push({
      grupo: dia === hojeStr ? 1 : 2, data: dia,
      tag: dia === hojeStr ? `Compromisso · hoje ${hora}` : `Compromisso · amanhã ${hora}`,
      titulo: c.titulo,
      detalhe: [c.projetos?.nome, c.local].filter(Boolean).join(' · ') || 'Escritório',
      acoes: c.projeto_id ? btnAbrir(`navigate('projeto-detalhe',{projetoId:'${c.projeto_id}'})`) : '',
    });
  });

  // Etapas — atrasadas ou com 100% das tarefas feitas
  const pctPorEtapa = new Map((execEtapas || []).map(e => [e.etapa_id, Number(e.percentual_execucao || 0)]));
  (etapas || []).forEach(et => {
    const pct = pctPorEtapa.get(et.id) || 0;
    const atrasada = et.data_fim && et.data_fim < hojeStr;
    if(pct >= 100){
      itens.push({
        grupo: atrasada ? 0 : 1, data: et.data_fim || hojeStr, tag: 'Etapa · pronta para concluir',
        titulo: `${et.nome} chegou a 100%`,
        detalhe: `${et.projetos?.nome || 'Projeto'} · todas as tarefas feitas${atrasada ? ' · prazo vencido' : ''}`,
        acoes: btnAbrir(`navigate('projeto-detalhe',{projetoId:'${et.projeto_id}',aba:'etapas'})`),
      });
    } else if(atrasada){
      itens.push({
        grupo: 0, data: et.data_fim, tag: 'Etapa · atrasada',
        titulo: `${et.nome} passou do prazo`,
        detalhe: `${et.projetos?.nome || 'Projeto'} · prazo ${fmtDataBR(et.data_fim)}`,
        acoes: btnAbrir(`navigate('projeto-detalhe',{projetoId:'${et.projeto_id}',aba:'etapas'})`),
      });
    }
  });


  // Horas orçadas — etapa acima de 80% do cálculo da proposta ligada
  const calculoPorProposta = new Map((calculos || []).map(c => [c.proposta_id, c]));
  (propostasLigadas || []).forEach(prop => {
    const calc = calculoPorProposta.get(prop.id);
    if(!calc || !prop.projeto_id) return;
    const pacoteChave = ['pocket','essencial','premium'].includes(calc.pacote_fechado) ? calc.pacote_fechado : 'essencial';
    const etapasProjeto = (todasEtapas || []).filter(e => e.projeto_id === prop.projeto_id);
    const tarefasProjeto = (tarefasProjetos || []).filter(t => t.projeto_id === prop.projeto_id);
    const idsTarefas = new Set(tarefasProjeto.map(t => t.id));
    const idsEtapas = new Set(etapasProjeto.map(e => e.id));
    const registrosProjeto = (registrosTempo || []).filter(r =>
      (r.tarefa_id && idsTarefas.has(r.tarefa_id)) || (r.etapa_id && idsEtapas.has(r.etapa_id)));
    const seg = segundosPorEtapaCalculo(etapasProjeto, tarefasProjeto, registrosProjeto);
    ETAPAS_CALCULO.forEach(et => {
      const orcado = numeroCalculo(calc.horas?.[et.chave]?.[pacoteChave]);
      if(orcado <= 0) return;
      const trabalhado = (seg[et.chave] || 0) / 3600;
      const pct = Math.round((trabalhado / orcado) * 100);
      if(pct < 80) return;
      itens.push({
        grupo: pct > 100 ? 0 : 2, data: hojeStr,
        tag: pct > 100 ? 'Horas · passou do orçado' : 'Horas · perto do limite',
        titulo: `${et.nome} em ${pct}% das horas orçadas`,
        detalhe: `${etapasProjeto[0]?.projetos?.nome || 'Projeto'} · ${fmtHorasDecimal(trabalhado)} de ${fmtHorasDecimal(orcado)} orçadas`,
        acoes: btnAbrir(`navigate('projeto-detalhe',{projetoId:'${prop.projeto_id}',aba:'produtividade'})`),
      });
    });
  });

  itens.sort((a, b) => a.grupo - b.grupo || String(a.data).localeCompare(String(b.data)));
  _centralHojeItens = itens;
  _centralHojeCarregada = true;
  renderCentralHojeHTML();
}

let abaFocoAtual = 'hoje';

function trocarAbaFoco(aba){
  abaFocoAtual = aba;
  document.querySelectorAll('#abasFoco .chip').forEach(c => c.classList.toggle('on', c.dataset.foco===aba));
  renderTarefasHoje(window._tarefasFoco || []);
}

function renderTarefasHoje(tarefas){
  // As do escritório aparecem no bloco próprio, pra não duplicar
  tarefas = (tarefas||[]).filter(t => t.projeto_id);
  window._tarefasFoco = tarefas;
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const hojeStr = dataLocalISO(hoje);
  const fimSemana = new Date(hoje); fimSemana.setDate(fimSemana.getDate() + 7);
  const fimSemanaStr = dataLocalISO(fimSemana);

  const grupos = {
    hoje:       tarefas.filter(t => t.prazo === hojeStr),
    atrasadas:  tarefas.filter(t => t.prazo && t.prazo < hojeStr),
    semana:     tarefas.filter(t => t.prazo && t.prazo > hojeStr && t.prazo <= fimSemanaStr),
    andamento:  tarefas.filter(t => t.status === 'em_andamento'),
  };

  // Tarefa avulsa/aleatória (sem prazo, ou com prazo bem lá na frente) não caía em
  // nenhuma aba acima e sumia da tela Início mesmo estando no kanban — essa aba
  // pega tudo que sobrou, pra nenhuma tarefa ficar invisível por aqui.
  const jaMostradas = new Set([...grupos.hoje, ...grupos.atrasadas, ...grupos.semana, ...grupos.andamento].map(t => t.id));
  grupos.outras = tarefas.filter(t => !jaMostradas.has(t.id));

  // Atualiza os contadores das abas
  const setCont = (id, n) => {
    const el = document.getElementById(id);
    if(el){ el.textContent = n; el.style.display = n > 0 ? '' : 'none'; }
  };
  setCont('contFocoHoje', grupos.hoje.length);
  setCont('contFocoAtrasadas', grupos.atrasadas.length);
  setCont('contFocoSemana', grupos.semana.length);
  setCont('contFocoAndamento', grupos.andamento.length);
  setCont('contFocoOutras', grupos.outras.length);

  const vazios = {
    hoje: 'Nenhuma tarefa com prazo pra hoje.',
    atrasadas: 'Nenhuma tarefa atrasada.',
    semana: 'Nada vencendo nos próximos 7 dias.',
    andamento: 'Nenhuma tarefa em andamento agora.',
    outras: 'Nenhuma outra tarefa em aberto.',
  };

  const lista = grupos[abaFocoAtual] || [];
  const cont = document.getElementById('tarefasHoje');

  if(lista.length === 0){
    cont.innerHTML = `<p class="muted" style="padding:18px;">${vazios[abaFocoAtual]}</p>`;
    return;
  }

  const CORES_STATUS_LINHA = { pendente:'var(--clay)', em_andamento:'var(--terracotta)', concluida:'var(--sage)' };
  cont.innerHTML = lista.map(t => {
    const atrasada = t.prazo && t.prazo < hojeStr;
    const etiqueta = atrasada ? `<span class="etiqueta atrasada">${fmtDataBR(t.prazo)}</span>`
      : t.status === 'em_andamento' ? '<span class="etiqueta rodando">em andamento</span>'
      : t.prazo === hojeStr ? '<span class="etiqueta hoje">hoje</span>'
      : t.prazo ? `<span class="etiqueta hoje">${fmtDataBR(t.prazo)}</span>` : '';
    return `<div class="linha-item" onclick="navigate('projeto-detalhe',{projetoId:'${t.projeto_id}'})">
      <span class="marca-status" style="background:${atrasada?'var(--alert)':(CORES_STATUS_LINHA[t.status]||'var(--terracotta)')};"></span>
      <div class="linha-txt">
        <p>${esc(t.titulo)}</p>
        <span>${esc(t.projetos?.nome||'')}</span>
      </div>
      ${etiqueta}
    </div>`;
  }).join('');
}

function renderGoogleAgenda(){
  const cont = document.getElementById('blocoGoogleAgenda');
  if(!GOOGLE_CALENDAR_EMAIL){
    cont.innerHTML = `<div class="card" style="font-size:13px;color:var(--graphite);">
      <p class="label" style="margin-bottom:6px;">Agenda do Google</p>
      Ainda não conectada. Veja com a equipe o passo a passo pra colar o e-mail da agenda em <span class="mono">GOOGLE_CALENDAR_EMAIL</span> no script.js.
    </div>`;
    return;
  }
  const src = `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(GOOGLE_CALENDAR_EMAIL)}&ctz=America%2FSao_Paulo&mode=WEEK&showTitle=0&showPrint=0&showCalendars=0&showTz=0`;
  cont.innerHTML = `<div class="card" style="padding:0;overflow:hidden;">
    <p class="label" style="margin:12px 0 0 14px;">Agenda do Google</p>
    <iframe src="${src}" style="border:0;width:100%;height:220px;display:block;" frameborder="0" scrolling="no"></iframe>
  </div>`;
}

const ICONES_REDE = {};
function iconePara(nome){
  return '';
}

function renderResumoProjetos(projetos, execucao, todasEtapas, execEtapas){
  const execMap = new Map((execucao||[]).map(e => [e.projeto_id, e]));
  const execEtapaMap = new Map((execEtapas||[]).map(e => [e.etapa_id, e.percentual_execucao]));
  const cont = document.getElementById('resumoProjetos');
  if(projetos.length===0){ cont.innerHTML = '<p class="muted">Nenhum projeto em andamento no momento.</p>'; return; }

  cont.innerHTML = projetos.map(p => {
    const ex = execMap.get(p.id) || { percentual_execucao:0 };
    const nomeCliente = p.clientes?.nome_completo || p.cliente || '';
    const etapasDoProjeto = (todasEtapas||[])
      .filter(e => e.projeto_id === p.id)
      .sort((a,b) => (a.ordem||0) - (b.ordem||0));

    return `<div class="card proj-card proj-card-mini" onclick="navigate('projeto-detalhe',{projetoId:'${p.id}'})">
      <div class="proj-thumb" style="${p.capa_url ? `background-image:url('${esc(p.capa_url)}');` : ''}">${p.capa_url ? '' : ''}</div>
      <p class="proj-title" style="font-size:13.5px;margin:10px 0 1px;">${esc(p.nome)}</p>
      ${nomeCliente ? `<p class="proj-client" style="font-size:12px;margin-bottom:8px;">${esc(nomeCliente)}</p>` : ''}
      <div class="bar"><div style="width:${ex.percentual_execucao}%"></div></div>
      <p class="barcaption">${ex.percentual_execucao}% concluído</p>
      ${etapasDoProjeto.length > 0 ? `
        <div class="etapas-mini">
          ${etapasDoProjeto.slice(0,6).map(e => {
            const pct = execEtapaMap.get(e.id) || 0;
            const cor = pct === 100 ? 'var(--sage)' : pct > 0 ? 'var(--terracotta)' : 'var(--line)';
            return `<div class="etapa-mini" title="${esc(e.nome)}: ${pct}%">
              <span class="etapa-mini-nome">${esc(e.nome)}</span>
              <span class="etapa-mini-pct" style="color:${pct>0?cor:'var(--graphite)'};">${pct}%</span>
            </div>`;
          }).join('')}
        </div>` : ''}
    </div>`;
  }).join('');
}

function renderLinksRapidos(linksRede, linksConhecimento){
  const contRede = document.getElementById('listaLinksRede');
  contRede.innerHTML = linksRede.length===0
    ? '<p class="muted" style="font-size:13px;">Nenhum link ainda — adicione o Instagram, WhatsApp, site...</p>'
    : linksRede.map(l => `
      <div class="quicklink-item">
        <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.nome)}</a>
        <button class="remove-link" onclick="excluirLinkRapido('${l.id}')">×</button>
      </div>`).join('');

  const contConhecimento = document.getElementById('listaLinksConhecimento');
  contConhecimento.innerHTML = linksConhecimento.length===0
    ? '<p class="muted" style="font-size:13px;">Nenhum link ainda — adicione referências, guias, materiais importantes...</p>'
    : linksConhecimento.map(l => `
      <div class="knowledge-item">
        <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.nome)}</a>
        <button class="remove-link" onclick="excluirLinkRapido('${l.id}')">remover</button>
      </div>`).join('');
}

async function criarLinkRapido(e, categoria){
  e.preventDefault();
  const sufixo = categoria==='rede_social' ? 'Rede' : 'Conhecimento';
  const nome = document.getElementById('lrNome'+sufixo).value.trim();
  const url = document.getElementById('lrUrl'+sufixo).value.trim();
  if(!nome || !url) return;
  const resultado = await sb.from('links_rapidos').insert({ categoria, nome, url, ordem: 0 });
  if(checarErro(resultado, 'salvar link')) return;
  e.target.reset();
  toggleForm(categoria==='rede_social' ? 'formLinkRede' : 'formLinkConhecimento', false);
  loadInicio();
}
async function excluirLinkRapido(id){
  await excluirComConfirmacao('links_rapidos', id, 'esse link', () => loadInicio());
}

function renderCalendario(){
  document.getElementById('calTitulo').textContent = `${MESES[mesRef.getMonth()]} ${mesRef.getFullYear()}`;
  const compromissosPorDia = new Set((window._compromissos||[]).map(c => chaveDia(new Date(c.data_hora))));
  const aniversariosPorDiaMes = new Set((window._todosAniversarios||[]).map(a => {
    const d = new Date(a.data_nascimento+'T00:00:00');
    return `${d.getMonth()}-${d.getDate()}`;
  }));
  const primeiroDia = new Date(mesRef.getFullYear(), mesRef.getMonth(), 1).getDay();
  const totalDias = new Date(mesRef.getFullYear(), mesRef.getMonth()+1, 0).getDate();
  const hoje = new Date();
  let html = '';
  for(let i=0;i<primeiroDia;i++) html += '<div></div>';
  for(let d=1; d<=totalDias; d++){
    const dataAtual = new Date(mesRef.getFullYear(), mesRef.getMonth(), d);
    const ehHoje = chaveDia(dataAtual) === chaveDia(hoje);
    const temCompromisso = compromissosPorDia.has(chaveDia(dataAtual));
    const temAniversario = aniversariosPorDiaMes.has(`${mesRef.getMonth()}-${d}`);
    const dots = (temCompromisso || temAniversario) && !ehHoje
      ? `<span style="display:flex;gap:2px;">${temCompromisso?'<span class="cal-dot" style="position:static;"></span>':''}${temAniversario?'<span class="cal-dot" style="position:static;background:var(--clay);"></span>':''}</span>`
      : '';
    html += `<div class="cal-day${ehHoje?' today':''}">${d}${dots}</div>`;
  }
  document.getElementById('calGrid').innerHTML = html;
}
function mudarMes(delta){
  mesRef = new Date(mesRef.getFullYear(), mesRef.getMonth()+delta, 1);
  renderCalendario();
}

/* Aniversários: calcula a próxima ocorrência (esse ano ou o que vem) */
function proximaOcorrenciaAniversario(dataNascStr){
  const nasc = new Date(dataNascStr+'T00:00:00');
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  let proxima = new Date(hoje.getFullYear(), nasc.getMonth(), nasc.getDate());
  if(proxima < hoje) proxima = new Date(hoje.getFullYear()+1, nasc.getMonth(), nasc.getDate());
  return proxima;
}

function renderAniversarios(clientesAniv, equipeAniv){
  const todos = [
    ...clientesAniv.map(c => ({ nome: c.nome_completo, data_nascimento: c.data_nascimento, tipo: 'Cliente' })),
    ...equipeAniv.map(e => ({ nome: e.nome, data_nascimento: e.data_nascimento, tipo: 'Equipe' })),
  ];
  window._todosAniversarios = todos;

  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const mesAtual = hoje.getMonth();

  const doMes = todos
    .filter(a => new Date(a.data_nascimento+'T00:00:00').getMonth() === mesAtual)
    .map(a => ({ ...a, proxima: proximaOcorrenciaAniversario(a.data_nascimento) }))
    .sort((a,b) => new Date(a.data_nascimento+'T00:00:00').getDate() - new Date(b.data_nascimento+'T00:00:00').getDate());

  const cont = document.getElementById('proximosAniversarios');
  if(doMes.length===0){
    cont.innerHTML = `<p class="muted" style="padding:16px;">Nenhum aniversário em ${MESES[mesAtual]}.</p>`;
    return;
  }
  cont.innerHTML = doMes.map(a => {
    const diasFalta = diasEntre(hoje, a.proxima);
    const emBreve = diasFalta >= 0 && diasFalta <= DIAS_ALERTA_ANIVERSARIO;
    return `<div class="aniv-linha">
      <span class="aniv-dia">${a.proxima.toLocaleDateString('pt-BR',{day:'2-digit'})}</span>
      <div class="linha-txt">
        <p>${esc(a.nome)}</p>
        <span>${a.tipo.toLowerCase()}</span>
      </div>
      ${emBreve ? `<span class="etiqueta hoje">${diasFalta===0?'hoje':diasFalta+' dia'+(diasFalta>1?'s':'')}</span>` : ''}
    </div>`;
  }).join('');
}

function renderCompromissos(){
  const agoraMs = Date.now() - 1000*60*60*6;
  const proximos = (window._compromissos||[]).filter(c => new Date(c.data_hora).getTime() >= agoraMs).slice(0,5);
  const cont = document.getElementById('listaCompromissos');
  if(proximos.length===0){ cont.innerHTML = '<p class="muted" style="padding:18px;">Nenhum compromisso agendado.</p>'; return; }
  cont.innerHTML = proximos.map(c => {
    const d = new Date(c.data_hora);
    return `<div class="linha-item" style="cursor:default;">
      <div class="datebox" style="flex-shrink:0;"><p class="day">${d.toLocaleDateString('pt-BR',{day:'2-digit'})}</p><p class="mon">${d.toLocaleDateString('pt-BR',{month:'short'})}</p></div>
      <div class="linha-txt">
        <p>${esc(c.titulo)}</p>
        <span>${d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}${c.local?` · ${esc(c.local)}`:''}${c.projetos?.nome?` · ${esc(c.projetos.nome)}`:''}</span>
      </div>
      <button class="remove-link" onclick="excluirCompromisso('${c.id}')">remover</button>
    </div>`;
  }).join('');
}

async function criarCompromisso(e){
  e.preventDefault();
  const titulo = document.getElementById('cpTitulo').value.trim();
  const projetoId = document.getElementById('cpProjeto').value;
  const dataHora = document.getElementById('cpDataHora').value;
  const local = document.getElementById('cpLocal').value.trim();
  if(!titulo || !dataHora) return;
  await sb.from('compromissos').insert({ titulo, projeto_id: projetoId||null, data_hora: new Date(dataHora).toISOString(), local: local||null });
  e.target.reset();
  toggleForm('formCompromisso', false);
  loadInicio();
}
async function excluirCompromisso(id){
  await excluirComConfirmacao('compromissos', id, 'esse compromisso', () => loadInicio());
}

/* ================= PROJETOS ================= */
const STATUS_PROJETO_LABEL = {em_andamento:'Em andamento',pausado:'Pausado',concluido:'Concluído',cancelado:'Cancelado'};

async function uploadFotoProjeto(file){
  if(!file) return null;
  const ext = file.name.split('.').pop();
  const nomeArquivo = `${crypto.randomUUID ? crypto.randomUUID() : Date.now()}.${ext}`;
  const { error } = await sb.storage.from('projetos-fotos').upload(nomeArquivo, file, { upsert: true });
  if(error){ alert('Não consegui enviar a foto: ' + error.message); return null; }
  const { data } = sb.storage.from('projetos-fotos').getPublicUrl(nomeArquivo);
  return data?.publicUrl || null;
}

async function preencherSelectClientes(...selectIds){
  const { data: clientes } = await sb.from('clientes').select('id,nome_completo').order('nome_completo');
  selectIds.forEach(id => {
    const el = document.getElementById(id);
    if(!el) return;
    el.innerHTML = '<option value="">Sem cliente vinculado</option>' +
      (clientes||[]).map(c => `<option value="${c.id}">${esc(c.nome_completo)}</option>`).join('');
  });
}

let verModelosAtivo = false;

async function loadProjetos(){
  const cont = document.getElementById('projetosGrid');
  cont.innerHTML = '<p class="muted">Carregando...</p>';
  await preencherSelectClientes('npClienteId');

  const [{ data: projetos }, { data: execucao }, { data: modelos }] = await Promise.all([
    sb.from('projetos').select('id,nome,cliente,cliente_id,status,data_prevista,capa_url,is_modelo,clientes(nome_completo)').eq('is_modelo', verModelosAtivo).order('criado_em',{ascending:false}),
    sb.from('v_projetos_execucao').select('projeto_id,percentual_execucao,total_tarefas'),
    sb.from('projetos').select('id,nome').eq('is_modelo', true).order('nome'),
  ]);

  document.getElementById('npModelo').innerHTML = '<option value="">Começar do zero</option>' +
    (modelos||[]).map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('');

  const btnModelos = document.getElementById('btnVerModelos');
  btnModelos.textContent = verModelosAtivo ? '← Ver projetos normais' : `Ver projetos-modelo${modelos?.length ? ` (${modelos.length})` : ''}`;

  const execMap = new Map((execucao||[]).map(e => [e.projeto_id, e]));
  if(!projetos || projetos.length===0){
    cont.innerHTML = `<p class="muted">${verModelosAtivo ? 'Nenhum projeto-modelo salvo ainda.' : 'Nenhum projeto cadastrado ainda.'}</p>`;
    return;
  }
  cont.innerHTML = projetos.map(p => {
    const ex = execMap.get(p.id) || { percentual_execucao:0, total_tarefas:0 };
    const nomeCliente = p.clientes?.nome_completo || p.cliente || '';
    return `<div class="card proj-card" onclick="navigate('projeto-detalhe',{projetoId:'${p.id}'})">
      ${p.capa_url ? `<div class="proj-thumb" style="background-image:url('${esc(p.capa_url)}');margin-bottom:10px;"></div>` : ''}
      <p class="label">${p.is_modelo ? '⧉ Modelo' : (STATUS_PROJETO_LABEL[p.status]||p.status)}</p>
      <p class="proj-title">${esc(p.nome)}</p>
      ${nomeCliente ? `<p class="proj-client">${esc(nomeCliente)}</p>` : '<div style="height:14px;"></div>'}
      ${p.is_modelo ? '' : `<div class="bar"><div style="width:${ex.percentual_execucao}%"></div></div>
      <p class="barcaption">${ex.percentual_execucao}% concluído${ex.total_tarefas ? ` · ${ex.total_tarefas} tarefas` : ''}</p>`}
    </div>`;
  }).join('');
}

function alternarVisaoModelos(){
  verModelosAtivo = !verModelosAtivo;
  loadProjetos();
}

async function criarProjeto(e){
  e.preventDefault();
  const nome = document.getElementById('npNome').value.trim();
  const clienteId = document.getElementById('npClienteId').value;
  const dataPrevista = document.getElementById('npData').value;
  const arquivoFoto = document.getElementById('npFoto').files[0];
  const modeloOrigemId = document.getElementById('npModelo').value;
  if(!nome) return;

  const capaUrl = await uploadFotoProjeto(arquivoFoto);

  const localizacao = document.getElementById('npLocalizacao')?.value.trim() || null;
  const valorContrato = document.getElementById('npValorContrato')?.value.trim() ? parseValorBR(document.getElementById('npValorContrato').value) : null;
  const resultado = await sb.from('projetos').insert({
    nome,
    cliente_id: clienteId || null,
    localizacao,
    data_prevista: dataPrevista || null,
    capa_url: capaUrl || null,
  }).select('id').single();
  if(checarErro(resultado, 'criar projeto')) return;
  const { data } = resultado;
  // 4.2 — valor do contrato (coluna nova, ver valor-contrato-projeto.sql).
  // Salva separado e sem travar a criação se o SQL ainda não foi rodado.
  if(data && valorContrato && !isNaN(valorContrato) && valorContrato > 0){
    await sb.from('projetos').update({ valor_contrato: valorContrato }).eq('id', data.id);
  }

  if(data && modeloOrigemId){
    await duplicarEstruturaProjeto(modeloOrigemId, data.id);
  } else if(data && templateEscolhido){
    await aplicarTemplateFabrica(templateEscolhido, data.id);
  }

  e.target.reset();
  limparTemplateEscolhido();
  toggleForm('formNovoProjeto', false);
  if(data) navigate('projeto-detalhe', { projetoId: data.id });
}

/* ================= DETALHE DO PROJETO ================= */
let projetoAtualId = null;
let dadosProjetoAtual = null;
let abaProjetoAtual = 'geral';

function trocarAbaProjeto(tab){
  if(tab === 'contrato') tab = 'anexos';
  abaProjetoAtual = tab;
  document.querySelectorAll('.pd-tabcontent').forEach(el => el.classList.toggle('hidden', el.id !== 'pdtab-'+tab));
  document.querySelectorAll('.pd-tab').forEach(btn => btn.classList.toggle('on', btn.dataset.tab===tab));
  const faixaDados = document.getElementById('pdDadosWrap');
  if(faixaDados) faixaDados.classList.toggle('fora-geral', tab !== 'geral');
  const abaAtiva = document.querySelector('.pd-tab.on');
  if(abaAtiva && abaAtiva.scrollIntoView) abaAtiva.scrollIntoView({ inline:'center', block:'nearest' });
  if(tab==='tarefas') loadQuadroProjeto();
  if(tab==='anexos'){ loadEntregas(); loadAnexos(); loadContratosFora(); }
  if(tab==='orcamentos') loadOrcamentosProjeto();
  if(tab==='especificacoes') loadEspecificacoes();
  if(tab==='produtividade') loadProdutividadeProjeto();
  if(tab==='atas') loadAtas();
  if(tab==='briefing') loadBriefing();
  if(tab==='checklist') loadChecklistRevisao();
  if(tab==='aprovacoes'){ loadAprovacoes(); loadGaleria3D(); }
}

/* ---------- Visão geral do projeto: faixa de dados, linha do tempo, compromissos ---------- */
function inicioDeHojeISO(){
  const d = new Date(); d.setHours(0,0,0,0);
  return d.toISOString();
}
/* "03/09" no ano corrente, "03/09/27" em outro ano */
function fmtDataCurta(iso){
  if(!iso) return '';
  const d = new Date(String(iso).slice(0,10)+'T00:00:00');
  const base = d.toLocaleDateString('pt-BR',{ day:'2-digit', month:'2-digit' });
  return d.getFullYear() === new Date().getFullYear() ? base : `${base}/${String(d.getFullYear()).slice(2)}`;
}

function montarFaixaDados(projeto){
  const vazio = '<span class="pd-dado-vazio">—</span>';
  const cel = (rot, valor, cls) => `<div class="pd-dado"><small>${rot}</small><span class="${cls||''}">${valor || vazio}</span></div>`;
  const cliente = projeto.clientes?.nome_completo || projeto.cliente;
  return `<div class="pd-dados">
      ${cel('Cliente', cliente ? esc(cliente) : '')}
      ${cel('Localização', projeto.localizacao ? esc(projeto.localizacao) : '')}
      ${cel('Valor do contrato', projeto.valor_contrato ? fmtMoeda(projeto.valor_contrato) : '')}
      ${cel('Início da obra', projeto.data_inicio_obra ? fmtDataBR(projeto.data_inicio_obra) : '')}
    </div>
    <button type="button" class="pd-dados-editar" onclick="trocarAbaProjeto('dados')">Editar dados</button>`;
}

function montarLinhaDoTempo(etapas, ctx){
  if(etapas.length === 0){
    return `<p class="muted" style="margin:0 0 12px;">Nenhuma etapa ainda. Cadastre as fases do projeto (ex: Briefing, Estudo preliminar, Anteprojeto) pra acompanhar o andamento aqui.</p>
      <button type="button" class="btn" onclick="novaEtapaDaLinhaDoTempo()">+ Cadastrar etapas</button>`;
  }
  const emAndamento = etapas.filter(e => e.status === 'em_andamento');
  const proxima = emAndamento.length === 0 ? etapas.find(e => e.status === 'pendente') : null;
  const atuais = new Set(emAndamento.map(e => e.id));
  if(proxima) atuais.add(proxima.id);

  const itens = etapas.map((et, i) => {
    const concluida = et.status === 'concluida';
    const atual = atuais.has(et.id);
    const dot = concluida ? '✓' : String(i + 1);
    const tag = concluida ? '<span class="tl-tag ok">Concluída</span>'
      : atual ? `<span class="tl-tag at">${et.status==='em_andamento' ? 'Etapa atual' : 'Próxima etapa'}</span>` : '';
    const mover = et.status === 'em_andamento' ? ''
      : `<button type="button" class="tl-mover" onclick="moverParaEtapa('${et.id}')">mover pra cá</button>`;

    const partes = [];
    if(et.data_inicio || et.data_fim) partes.push(`${et.data_inicio ? fmtDataCurta(et.data_inicio) : '?'} → ${et.data_fim ? fmtDataCurta(et.data_fim) : '?'}`);
    const resp = et.responsavel_id ? ctx.equipeMap.get(et.responsavel_id) : null;
    if(resp && !concluida) partes.push(`responsável: ${esc(resp)}`);
    if(concluida){
      partes.push(et.termo_status === 'assinado'
        ? `termo assinado${et.termo_assinado_em ? ` em ${fmtDataCurta(dataLocalISO(new Date(et.termo_assinado_em)))}` : ''}`
        : 'termo ainda não assinado');
    }
    const bloqueio = (!concluida && et.bloqueado_por) ? ctx.etapaNomeMap.get(et.bloqueado_por) : null;
    if(bloqueio && et.status === 'pendente') partes.push(`começa depois de ${esc(bloqueio)}`);
    if(partes.length === 0 && !concluida) partes.push('sem datas ainda');

    let caixa = '';
    if(atual){
      const dela = ctx.tarefas.filter(t => t.etapa_id === et.id);
      const feitas = dela.filter(t => t.status === 'concluida').length;
      const pct = dela.length ? Math.round(feitas / dela.length * 100) : 0;
      let prazoTxt = '';
      if(et.data_fim){
        const dias = Math.round((new Date(et.data_fim+'T00:00:00') - ctx.hoje) / 86400000);
        const rel = dias > 1 ? `faltam ${dias} dias` : dias === 1 ? 'falta 1 dia' : dias === 0 ? 'termina hoje' : `atrasada há ${-dias} dia${dias===-1?'':'s'}`;
        prazoTxt = `<span>Entrega em ${fmtDataCurta(et.data_fim)}</span><span class="${dias<0?'tl-atraso':''}">${rel}</span>`;
      }
      caixa = `<div class="tl-caixa">
        <div class="tl-caixa-linha">
          <span>${dela.length ? `${feitas} de ${dela.length} tarefas feitas` : 'Nenhuma tarefa nessa etapa ainda'}</span>
          <button type="button" class="tl-link" onclick="quadroVerEtapa('${et.id}')">Ver tarefas desta etapa →</button>
        </div>
        <div class="bar"><div style="width:${pct}%"></div></div>
        <div class="tl-caixa-linha">${prazoTxt || '<span class="muted">Sem data de entrega</span>'}</div>
        ${et.status === 'em_andamento' ? `<div class="tl-caixa-acoes">${dela.length && pct === 100 ? '<p style="margin:0 0 8px;font-size:12.5px;color:var(--sage);font-weight:600;">Todas as tarefas feitas. Pode concluir a etapa.</p>' : ''}<button type="button" class="${dela.length && pct === 100 ? 'btn' : 'btn-contorno'}" onclick="concluirEtapaDaLinhaDoTempo('${et.id}')">✓ Concluir etapa</button></div>` : ''}
      </div>`;
    }

    return `<div class="tl-item${atual ? ' atual' : ''}${concluida ? ' feita' : ''}">
      <span class="tl-dot">${dot}</span>
      <div class="tl-titulo"><b>${esc(et.nome)}</b>${tag}${mover}</div>
      <p class="tl-meta">${partes.join(' · ')}</p>
      ${caixa}
    </div>`;
  });
  return `<div class="tl">${itens.join('')}</div>`;
}

function novaEtapaDaLinhaDoTempo(){
  trocarAbaProjeto('etapas');
  const campo = document.getElementById('etNome');
  if(campo){ campo.scrollIntoView({ block:'center' }); campo.focus(); }
}

async function concluirEtapaDaLinhaDoTempo(id){
  await alternarEtapaStatus(id, 'em_andamento');
}

/* "Mover pra cá": esta etapa vira a etapa atual. A que estava em andamento é concluída
   (se a nova está à frente) ou volta a pendente (se a nova está atrás). O resto não muda. */
async function moverParaEtapa(id){
  const lista = window._etapasProjeto || [];
  const alvo = lista.find(e => e.id === id);
  if(!alvo) return;
  const posAlvo = lista.indexOf(alvo);
  const outras = lista.filter(e => e.status === 'em_andamento' && e.id !== id);
  const aConcluir = outras.filter(e => lista.indexOf(e) < posAlvo);
  const aVoltar = outras.filter(e => lista.indexOf(e) > posAlvo);

  const linhas = [`• "${alvo.nome}" passa a ser a etapa atual (em andamento).`];
  aConcluir.forEach(e => linhas.push(`• "${e.nome}" fica como concluída.`));
  aVoltar.forEach(e => linhas.push(`• "${e.nome}" volta para pendente.`));
  linhas.push('As outras etapas não mudam.');
  if(!confirm(`Mover o projeto para a etapa "${alvo.nome}"?\n\n${linhas.join('\n')}`)) return;

  let r = await sb.from('etapas').update({ status: 'em_andamento' }).eq('id', id);
  if(checarErro(r, 'mover para a etapa')) return;
  for(const e of aConcluir){
    r = await sb.from('etapas').update({ status: 'concluida' }).eq('id', e.id);
    if(checarErro(r, 'concluir a etapa anterior')) return;
  }
  for(const e of aVoltar){
    r = await sb.from('etapas').update({ status: 'pendente' }).eq('id', e.id);
    if(checarErro(r, 'voltar a etapa para pendente')) return;
  }
  for(const e of aConcluir) await executarAutomacaoEtapa(e.id);
  loadProjetoDetalhe(projetoAtualId);
}

async function marcarTarefaFeitaNaVisaoGeral(id){
  const r = await sb.from('tarefas').update({ status:'concluida', concluida_em:new Date().toISOString() }).eq('id', id);
  if(checarErro(r, 'marcar tarefa como feita')) return;
  loadProjetoDetalhe(projetoAtualId);
}

function renderCompromissosProjeto(lista){
  const el = document.getElementById('compromissosProjeto');
  if(!el) return;
  const itens = lista || [];
  if(itens.length === 0){
    el.innerHTML = '<p class="muted" style="margin:0;font-size:13px;">Nenhum compromisso marcado pra esse projeto. Reuniões, visitas e entregas combinadas aparecem aqui.</p>';
    return;
  }
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const LIMITE = 4;
  el.innerHTML = itens.slice(0, LIMITE).map(c => {
    const d = new Date(c.data_hora);
    const dia = new Date(d); dia.setHours(0,0,0,0);
    const dias = Math.round((dia - hoje) / 86400000);
    const quando = dias === 0 ? 'Hoje' : dias === 1 ? 'Amanhã' : dias > 1 && dias <= 7 ? `em ${dias} dias` : '';
    const semana = d.toLocaleDateString('pt-BR',{ weekday:'long' }).replace('-feira','');
    const data = d.toLocaleDateString('pt-BR',{ day:'2-digit', month:'2-digit' });
    const hora = d.toLocaleTimeString('pt-BR',{ hour:'2-digit', minute:'2-digit' });
    return `<div class="comp-item">
      <div class="comp-info">
        <p class="comp-titulo">${esc(c.titulo)}</p>
        <p class="comp-meta">${semana}, ${data} · ${hora}${c.local ? ` · ${esc(c.local)}` : ''}</p>
      </div>
      <div class="comp-lado">
        ${quando ? `<span class="comp-quando${dias===0?' hoje':''}">${quando}</span>` : ''}
        <button type="button" class="remove-link" onclick="excluirCompromissoProjeto('${c.id}')">remover</button>
      </div>
    </div>`;
  }).join('') + (itens.length > LIMITE ? `<p class="muted" style="font-size:12px;margin:2px 0 0;">+ ${itens.length-LIMITE} na agenda</p>` : '');
}

async function recarregarCompromissosProjeto(){
  const { data } = await sb.from('compromissos').select('id,titulo,data_hora,local').eq('projeto_id', projetoAtualId).gte('data_hora', inicioDeHojeISO()).order('data_hora', { ascending: true });
  renderCompromissosProjeto(data);
}

async function adicionarCompromissoProjeto(e){
  e.preventDefault();
  const titulo = document.getElementById('cpjTitulo').value.trim();
  const dataHora = document.getElementById('cpjDataHora').value;
  const local = document.getElementById('cpjLocal').value.trim();
  if(!titulo || !dataHora) return;
  const r = await sb.from('compromissos').insert({ titulo, projeto_id: projetoAtualId, data_hora: new Date(dataHora).toISOString(), local: local || null });
  if(checarErro(r, 'salvar compromisso')) return;
  e.target.reset();
  toggleForm('formCompromissoProjeto', false);
  recarregarCompromissosProjeto();
}

async function excluirCompromissoProjeto(id){
  await excluirComConfirmacao('compromissos', id, 'esse compromisso', () => recarregarCompromissosProjeto());
}

async function loadProjetoDetalhe(projetoId, abaAlvo){
  const trocandoDeProjeto = projetoAtualId !== projetoId;
  projetoAtualId = projetoId;
  if(abaAlvo) abaProjetoAtual = abaAlvo;
  else if(trocandoDeProjeto) abaProjetoAtual = 'geral';
  trocarAbaProjeto(abaProjetoAtual);

  const [
    { data: projeto }, { data: etapas }, { data: tarefas }, { data: parcelas },
    { data: responsaveis }, { data: equipe }, { data: visitas }, { data: relatorios }, { data: execEtapas },
    { data: ambientes }, { data: rentabilidade },
    { data: temposEtapaAbertos }, { data: temposEtapaFechados }, { data: execucaoProjeto },
    { data: compromissosProjeto }
  ] = await Promise.all([
    sb.from('projetos').select('*, clientes(nome_completo)').eq('id', projetoId).single(),
    sb.from('etapas').select('*').eq('projeto_id', projetoId).order('ordem'),
    sb.from('tarefas').select('id,titulo,status,terceirizado,prazo,data_inicio,etapa_id,ambiente_id,ordem_manual,ambientes(nome),prioridade').eq('projeto_id', projetoId).eq('arquivada', false).order('ordem_manual',{ascending:true,nullsFirst:false}).order('criado_em',{ascending:true}),
    sb.from('financeiro_parcelas').select('id,descricao,valor,vencimento,status,data_pagamento').eq('projeto_id', projetoId).order('vencimento'),
    sb.from('tarefas_responsaveis').select('tarefa_id,equipe(nome)'),
    sb.from('equipe').select('id,nome').eq('ativo', true).order('nome'),
    sb.from('registros_visita').select('*').eq('projeto_id', projetoId).order('data',{ascending:false}),
    sb.from('relatorios_obra').select('*').eq('projeto_id', projetoId).order('criado_em',{ascending:false}),
    sb.from('v_etapas_execucao').select('etapa_id,percentual_execucao,total_tarefas'),
    sb.from('ambientes').select('*').eq('projeto_id', projetoId).order('ordem'),
    sb.from('v_rentabilidade_projeto').select('*').eq('projeto_id', projetoId).maybeSingle(),
    sb.from('tarefas_tempo').select('id,etapa_id,equipe_id,inicio,equipe(nome)').not('etapa_id','is',null).is('fim', null),
    sb.from('tarefas_tempo').select('etapa_id,duracao_segundos').not('etapa_id','is',null).not('duracao_segundos','is',null),
    sb.from('v_projetos_execucao').select('percentual_execucao,total_tarefas').eq('projeto_id', projetoId).maybeSingle(),
    sb.from('compromissos').select('id,titulo,data_hora,local').eq('projeto_id', projetoId).gte('data_hora', inicioDeHojeISO()).order('data_hora', { ascending: true }),
  ]);
  if(!projeto) { navigate('projetos'); return; }
  dadosProjetoAtual = projeto;

  // Cronômetros de etapa: os que estão rodando agora e o total já registrado
  window._temposEtapaAbertos = temposEtapaAbertos || [];
  const totalPorEtapa = new Map();
  (temposEtapaFechados||[]).forEach(t => {
    totalPorEtapa.set(t.etapa_id, (totalPorEtapa.get(t.etapa_id)||0) + (t.duracao_segundos||0));
  });
  window._tempoTotalPorEtapa = totalPorEtapa;
  window._equipeAtiva = equipe || []; // usado pelo cronômetro por etapa (quem pode "iniciar")
  // 4.8 — responsável das pendências da visita.
  const selPendResp = document.getElementById('vsPendResp');
  if(selPendResp) selPendResp.innerHTML = '<option value="">Responsável pelas pendências</option>' + (equipe||[]).map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('');

  document.getElementById('pdCliente').textContent = projeto.clientes?.nome_completo || projeto.cliente || '';
  document.getElementById('pdNome').textContent = projeto.nome;
  document.getElementById('pdStatus').innerHTML = Object.entries(STATUS_PROJETO_LABEL)
    .map(([v,l]) => `<option value="${v}" ${v===projeto.status?'selected':''}>${l}</option>`).join('');

  atualizarAvisoProjetoPronto(projeto, execucaoProjeto);

  const respPorTarefa = new Map();
  (responsaveis||[]).forEach(r => {
    if(!r.equipe?.nome) return;
    const atual = respPorTarefa.get(r.tarefa_id) || [];
    atual.push(r.equipe.nome);
    respPorTarefa.set(r.tarefa_id, atual);
  });

  /* ---- Etapas (aba própria) ---- */
  const equipeMap = new Map((equipe||[]).map(m => [m.id, m.nome]));
  const execEtapaMap = new Map((execEtapas||[]).map(e => [e.etapa_id, e]));
  const etapaNomeMap = new Map((etapas||[]).map(e => [e.id, e.nome]));

  /* 1.1 — Tarefa sem prazo próprio herda o prazo (data_fim) da etapa dela */
  const etapaPrazoMap = new Map((etapas||[]).map(e => [e.id, e.data_fim]));
  aplicarPrazoEfetivo(tarefas, etapaPrazoMap);

  document.getElementById('etResponsavel').innerHTML = '<option value="">Sem responsável</option>' + (equipe||[]).map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('');
  document.getElementById('etBloqueadaPor').innerHTML = '<option value="">Não depende de outra etapa</option>' + (etapas||[]).map(et => `<option value="${et.id}">${esc(et.nome)}</option>`).join('');

  /* ---- Ambientes do projeto ---- */
  window._ambientesProjeto = ambientes || [];
  document.getElementById('listaAmbientes').innerHTML = (ambientes||[]).length===0
    ? '<p class="muted" style="font-size:12.5px;">Nenhum ambiente cadastrado ainda.</p>'
    : ambientes.map(a => `<span class="chip on" style="cursor:default;">
        ${esc(a.nome)}
        <button onclick="duplicarAmbiente('${a.id}','${esc(a.nome).replace(/'/g,"\\'")}')" title="Duplicar com o checklist inteiro" style="background:none;border:none;color:inherit;cursor:pointer;font-size:12px;margin-left:6px;">⧉</button>
        <button onclick="excluirAmbiente('${a.id}')" style="background:none;border:none;color:inherit;cursor:pointer;font-size:12px;margin-left:2px;">×</button>
      </span>`).join('');

  const PRIORIDADE_LABEL = { baixa:'Baixa', media:'Média', alta:'Alta' };
  const PRIORIDADE_COR = { baixa:'var(--sage)', media:'var(--clay)', alta:'var(--alert)' };

  document.getElementById('listaEtapasCompleta').innerHTML = (etapas||[]).length===0
    ? '<p class="muted">Nenhuma etapa ainda.</p>'
    : etapas.map(et => {
      const ex = execEtapaMap.get(et.id) || { percentual_execucao:0, total_tarefas:0 };
      const bloqueio = et.bloqueado_por ? etapaNomeMap.get(et.bloqueado_por) : null;
      const tarefasDaEtapa = (tarefas||[]).filter(t => t.etapa_id === et.id);

      const feitasEtapa = tarefasDaEtapa.filter(t => t.status==='concluida').length;

      return `<div class="task-card">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
          <button class="btn-ghost" style="text-align:left;padding:0;flex:1;" onclick="alternarEtapaStatus('${et.id}','${et.status}')">
            <span style="font-size:14px;color:var(--ink);font-weight:500;">${esc(et.nome)}</span>
            <span class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);display:block;margin-top:2px;">${et.status==='pendente'?'Pendente':et.status==='em_andamento'?'Em andamento':'Concluída'} · clique pra avançar</span>
          </button>
          <div style="display:flex;gap:8px;flex-shrink:0;">
            <button class="edit-link" onclick="abrirModalEditarEtapa('${et.id}')">editar</button>
            <button class="remove-link" onclick="excluirEtapa('${et.id}')">remover</button>
          </div>
        </div>

        ${renderCronometroEtapa(et)}

        <div class="bar" style="margin:10px 0 4px;"><div style="width:${ex.percentual_execucao}%"></div></div>
        <p class="barcaption" style="margin:0 0 8px;">${ex.percentual_execucao}% concluído${ex.total_tarefas?` · ${ex.total_tarefas} tarefas`:''}</p>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          <span class="badge line" style="color:${PRIORIDADE_COR[et.prioridade]||'var(--graphite)'};">Prioridade ${PRIORIDADE_LABEL[et.prioridade]||et.prioridade}</span>
          ${et.responsavel_id && equipeMap.get(et.responsavel_id) ? `<span class="badge line">${esc(equipeMap.get(et.responsavel_id))}</span>` : ''}
          ${et.data_inicio || et.data_fim ? `<span class="badge line">${et.data_inicio?fmtDataBR(et.data_inicio):'?'} → ${et.data_fim?fmtDataBR(et.data_fim):'?'}</span>` : ''}
          ${bloqueio ? `<span class="badge alert">Depende de: ${esc(bloqueio)}</span>` : ''}
        </div>
        ${et.resumo ? `<p style="font-size:12.5px;color:var(--graphite);margin:0 0 8px;">${esc(et.resumo)}</p>` : ''}

        <div style="border-top:1px solid var(--line);padding-top:10px;margin-top:4px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <span class="muted" style="font-size:12.5px;">${tarefasDaEtapa.length ? `${feitasEtapa}/${tarefasDaEtapa.length} tarefas feitas` : 'Nenhuma tarefa nessa etapa ainda'}</span>
          <button type="button" class="btn-ghost" style="font-size:12.5px;" onclick="quadroVerEtapa('${et.id}')">Ver no quadro →</button>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding-top:8px;margin-top:10px;">
          <span class="mono" style="font-size:11.5px;text-transform:uppercase;color:${et.termo_status==='assinado'?'var(--sage)':'var(--graphite)'};">Termo: ${et.termo_status==='assinado'?'Assinado':'Pendente'}</span>
          <div style="display:flex;gap:8px;">
            <button class="btn-ghost" style="font-size:12px;padding:0;" onclick="abrirTermoEtapa('${et.id}')">ver termo</button>
            ${et.termo_status!=='assinado' ? `<button class="btn-ghost" style="font-size:12px;color:var(--sage);padding:0;" onclick="marcarTermoAssinado('${et.id}')">marcar assinado</button>` : ''}
          </div>
        </div>
      </div>`;
    }).join('');

  /* ---- Tarefas abertas na visão geral (o trabalho de verdade fica na aba Tarefas) ---- */
  const hojeResumo = new Date(); hojeResumo.setHours(0,0,0,0);
  const nAFazer = (tarefas||[]).filter(t => t.status==='pendente').length;
  const nFazendo = (tarefas||[]).filter(t => t.status==='em_andamento').length;
  const nFeitas = (tarefas||[]).filter(t => t.status==='concluida').length;
  const emAberto = (tarefas||[]).filter(t => t.status!=='concluida');
  const atrasadaT = t => !!(t.prazo && new Date(t.prazo+'T00:00:00') < hojeResumo);
  const atrasadasResumo = emAberto.filter(atrasadaT);
  const ordemAberta = t => atrasadaT(t) ? 0 : t.status==='em_andamento' ? 1 : 2;
  const abertasOrdenadas = emAberto.slice().sort((a,b) =>
    ordemAberta(a) - ordemAberta(b) || String(a.prazo||'9999-12-31').localeCompare(String(b.prazo||'9999-12-31')));
  const LIMITE_ABERTAS = 5;
  const cartaoAberto = t => {
    const quem = respPorTarefa.get(t.id) || [];
    const atras = atrasadaT(t);
    const etapaNome = t.etapa_id ? etapaNomeMap.get(t.etapa_id) : null;
    const avatares = quem.slice(0,2).map(n => `<span class="ta-av" title="${esc(n)}">${esc(n.trim().charAt(0).toUpperCase())}</span>`).join('');
    return `<div class="ta-item">
      <button type="button" class="ta-ck" title="Marcar como feita" aria-label="Marcar como feita" onclick="marcarTarefaFeitaNaVisaoGeral('${t.id}')"></button>
      <div class="ta-corpo" onclick="abrirModalEditarTarefa('${t.id}')">
        <p class="ta-titulo">${esc(t.titulo)}</p>
        <div class="ta-chips">
          ${t.status==='em_andamento' ? '<span class="ta-chip fazendo">Fazendo</span>' : ''}
          ${etapaNome ? `<span class="ta-chip etapa">${esc(etapaNome)}</span>` : ''}
          ${t.ambientes?.nome ? `<span class="ta-chip amb">${esc(t.ambientes.nome)}</span>` : ''}
          ${t.prazo ? `<span class="ta-chip ${atras?'atraso':'prazo'}">${atras?'atrasada · ':''}${fmtDataBR(t.prazo)}</span>` : ''}
          ${avatares ? `<span class="ta-avs">${avatares}</span>` : ''}
        </div>
      </div>
    </div>`;
  };
  document.getElementById('tarefasAbertasTitulo').textContent = emAberto.length ? `Tarefas abertas · ${emAberto.length}` : 'Tarefas abertas';
  document.getElementById('resumoTarefasProjeto').innerHTML = (tarefas||[]).length===0
    ? `<p class="muted" style="margin:0 0 12px;">Nenhuma tarefa ainda. Crie a primeira no quadro, é só digitar e apertar Enter.</p>
       <button type="button" class="btn" onclick="trocarAbaProjeto('tarefas')">Ir para o quadro →</button>`
    : emAberto.length===0
      ? `<p class="muted" style="margin:0;">Todas as tarefas foram concluídas. 🎉</p>`
      : `${abertasOrdenadas.slice(0, LIMITE_ABERTAS).map(cartaoAberto).join('')}
         ${emAberto.length>LIMITE_ABERTAS ? `<p class="muted" style="font-size:12px;margin:2px 0 0;">+ ${emAberto.length-LIMITE_ABERTAS} no quadro</p>` : ''}
         <p class="resumo-contagem-linha" style="margin-top:10px;">A fazer <b>${nAFazer}</b> · Fazendo <b>${nFazendo}</b> · Feito <b>${nFeitas}</b></p>`;

  /* ---- Linha do tempo (etapas do projeto) ---- */
  window._etapasProjeto = etapas || [];
  document.getElementById('linhaDoTempo').innerHTML = montarLinhaDoTempo(etapas||[], { tarefas: tarefas||[], etapaNomeMap, equipeMap, hoje: hojeResumo });

  /* ---- Compromissos do projeto ---- */
  renderCompromissosProjeto(compromissosProjeto);

  /* ---- Faixa de dados do projeto ---- */
  document.getElementById('pdDadosWrap').innerHTML = montarFaixaDados(projeto);

  /* ---- Financeiro ---- */
  const total = (parcelas||[]).reduce((s,p) => s + Number(p.valor), 0);
  const parcelasPagas = (parcelas||[]).filter(p => p.status==='pago');
  const parcelasAbertas = (parcelas||[]).filter(p => p.status!=='pago');
  const recebido = parcelasPagas.reduce((s,p) => s + Number(p.valor), 0);
  const parcelasAtrasadas = parcelasAbertas.filter(p => p.vencimento && new Date(p.vencimento+'T00:00:00') < hojeResumo);
  document.getElementById('pdResumoFinanceiro').innerHTML = total > 0
    ? `Total ${fmtMoeda(total)} · recebido ${fmtMoeda(recebido)}${parcelasAtrasadas.length ? ` · <span style="color:var(--alert);font-weight:600;">${parcelasAtrasadas.length} atrasada${parcelasAtrasadas.length>1?'s':''}</span>` : ''}`
    : '';
  document.getElementById('listaParcelasProjeto').innerHTML = (parcelas||[]).length===0
    ? '<p class="muted" style="margin:14px 0 0;">Nenhuma parcela ainda. Use "Gerar parcelas do contrato" ou lance uma parcela avulsa.</p>'
    : (total > 0 ? `<div class="fin-barra"><div class="bar"><div style="width:${Math.min(100, Math.round(recebido/total*100))}%;background:var(--sage);"></div></div></div>` : '')
      + '<div class="parcelas-lista">' + parcelas.map(p => {
      const atrasada = parcelasAtrasadas.includes(p);
      const st = p.status==='pago' ? ['Pago','ok'] : atrasada ? ['Atrasada','atraso'] : ['A vencer',''];
      return `<div class="parcela-linha">
        <div class="parcela-info">
          <p class="parcela-desc">${esc(p.descricao || 'Parcela')}</p>
          <p class="parcela-meta">${fmtMoeda(p.valor)} · ${fmtDataBR(p.vencimento)}</p>
        </div>
        <span class="parcela-st ${st[1]}">${st[0]}</span>
        <div class="parcela-acoes">
          ${p.status!=='pago'
            ? `<button class="btn-ghost" style="font-size:12px;color:var(--sage);padding:0;" onclick="marcarParcelaProjetoPaga('${p.id}')">marcar pago</button>`
            : `<button class="edit-link" onclick="imprimirRecibo('${p.id}')">recibo</button>`}
          <button class="remove-link" onclick="excluirParcelaProjeto('${p.id}')">remover</button>
        </div>
      </div>`;
    }).join('') + '</div>';

  /* ---- Rentabilidade (recolhida; o resumo aparece na linha de cima) ---- */
  if(rentabilidade){
    // 4.4 — custo de horas zerado não é custo zero: é custo não calculado.
    // Sem custo por hora em Equipe, o lucro não dá para calcular e não
    // deve aparecer igual ao recebido.
    const custoCalculado = Number(rentabilidade.custo_horas) > 0;
    const lucro = Number(rentabilidade.recebido) - Number(rentabilidade.despesas) - Number(rentabilidade.custo_horas);
    document.getElementById('rentResumo').innerHTML = custoCalculado
      ? `<span style="color:${lucro>=0?CORES.pago:CORES.atrasado};">${fmtMoeda(lucro)}</span>`
      : '<span>—</span>';
    document.getElementById('cardRentabilidade').innerHTML = `
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;"><span style="color:var(--graphite);">Recebido</span><span>${fmtMoeda(rentabilidade.recebido)}</span></div>
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;"><span style="color:var(--graphite);">Despesas do projeto</span><span>− ${fmtMoeda(rentabilidade.despesas)}</span></div>
      <div style="display:flex;justify-content:space-between;margin-bottom:10px;"><span style="color:var(--graphite);">Custo de horas</span><span>${custoCalculado ? `− ${fmtMoeda(rentabilidade.custo_horas)}` : 'não calculado'}</span></div>
      <div style="display:flex;justify-content:space-between;border-top:1px solid var(--line);padding-top:8px;">
        <span style="font-weight:600;">Lucro estimado</span>
        <span style="font-weight:600;color:${custoCalculado && lucro>=0?CORES.pago:CORES.atrasado};">${custoCalculado ? fmtMoeda(lucro) : '—'}</span>
      </div>
      <p class="muted" style="font-size:12px;margin:10px 0 0;">${custoCalculado
        ? 'Só conta parcelas e despesas já marcadas como pagas, e horas registradas no cronômetro. Cadastre o "custo por hora" de cada pessoa em Equipe pra esse número ficar mais preciso.'
        : 'Sem o custo por hora cadastrado em Equipe, o lucro não dá para calcular. Cadastre o custo por hora de cada pessoa para ver o lucro estimado.'}</p>
    `;
  } else {
    document.getElementById('rentResumo').textContent = '';
    document.getElementById('cardRentabilidade').innerHTML = '<p class="muted">Sem dados suficientes ainda.</p>';
  }

  /* ---- Cabeçalho (execução) ---- */
  const totalTarefas = (tarefas||[]).length;
  const pctExec = (execucaoProjeto && execucaoProjeto.total_tarefas > 0)
    ? Math.round(Number(execucaoProjeto.percentual_execucao) || 0)
    : (totalTarefas ? Math.round(nFeitas / totalTarefas * 100) : 0);
  const etapaAtual = (etapas||[]).find(e => e.status==='em_andamento') || (etapas||[]).find(e => e.status==='pendente');
  document.getElementById('pdProgresso').innerHTML = (totalTarefas === 0 && !etapaAtual) ? '' : `
    <div class="pd-prog-barra"><div class="bar"><div style="width:${pctExec}%"></div></div></div>
    <span class="pd-prog-txt"><b>${pctExec}%</b> executado${totalTarefas ? ` · ${nFeitas} de ${totalTarefas} tarefas` : ''}${etapaAtual ? ` · etapa atual: <b>${esc(etapaAtual.nome)}</b>` : ''}</span>`;

  /* ---- Visitas ---- */
  document.getElementById('listaVisitas').innerHTML = (visitas||[]).length===0
    ? '<p class="muted">Nenhuma visita registrada ainda.</p>'
    : visitas.map(v => `
      <div class="task-card">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <p class="task-title">${fmtDataBR(v.data)}${v.local?` · ${esc(v.local)}`:''}</p>
          <button class="remove-link" onclick="excluirVisita('${v.id}')">remover</button>
        </div>
        ${v.participantes ? `<p style="font-size:12px;color:var(--graphite);margin:4px 0;">Participantes: ${esc(v.participantes)}</p>` : ''}
        ${v.assuntos ? `<p style="font-size:13px;margin:6px 0;">${esc(v.assuntos)}</p>` : ''}
        ${v.link_fotos ? `<p style="font-size:12.5px;margin:6px 0 0;"><a href="${esc(v.link_fotos)}" target="_blank" rel="noopener">Ver fotos da visita</a></p>` : ''}
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button class="pill" style="color:${v.feito?'var(--sage)':'var(--graphite)'};border-color:${v.feito?'var(--sage)':'var(--line)'};" onclick="alternarVisitaFlag('${v.id}','feito',${v.feito})">${v.feito?'Feito':'Marcar feito'}</button>
          <button class="pill" style="color:${v.enviado?'var(--sage)':'var(--graphite)'};border-color:${v.enviado?'var(--sage)':'var(--line)'};" onclick="alternarVisitaFlag('${v.id}','enviado',${v.enviado})">${v.enviado?'Enviado ao cliente':'Marcar enviado'}</button>
        </div>
      </div>`).join('');

  document.getElementById('roVisita').innerHTML = '<option value="">Baseado em qual visita? (opcional)</option>' +
    (visitas||[]).map(v => `<option value="${v.id}">${fmtDataBR(v.data)}${v.local?' · '+esc(v.local):''}</option>`).join('');

  /* ---- Relatórios ---- */
  document.getElementById('listaRelatorios').innerHTML = (relatorios||[]).length===0
    ? '<p class="muted">Nenhum relatório gerado ainda.</p>'
    : relatorios.map(r => `
      <div class="task-card" style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <p style="font-size:13.5px;font-weight:500;margin:0;">Relatório de visita · ${fmtDataBR(r.data_visita)}</p>
          ${r.objetivo_visita ? `<p style="font-size:12px;color:var(--graphite);margin:2px 0 0;">${esc(r.objetivo_visita)}</p>` : ''}
        </div>
        <div style="display:flex;gap:10px;">
          <button class="btn-ghost" style="font-size:12px;padding:0;" onclick="abrirRelatorio('${r.id}')">ver / imprimir</button>
          <button class="remove-link" onclick="excluirRelatorio('${r.id}')">remover</button>
        </div>
      </div>`).join('');
  window._relatoriosProjeto = relatorios || [];

  /* ---- Dados da obra ---- */
  await preencherSelectClientes('doClienteId');
  document.getElementById('doClienteId').value = projeto.cliente_id || '';
  document.getElementById('doFotoAtual').innerHTML = projeto.capa_url
    ? `<div class="proj-thumb" style="background-image:url('${esc(projeto.capa_url)}');width:180px;margin-bottom:8px;"></div>`
    : '<p class="muted" style="font-size:13px;margin-bottom:8px;">Nenhuma foto de capa ainda.</p>';
  document.getElementById('doLocalizacao').value = projeto.localizacao || '';
  document.getElementById('doValorContrato').value = projeto.valor_contrato ? fmtMoeda(projeto.valor_contrato) : '';
  document.getElementById('doDataInicio').value = projeto.data_inicio_obra || '';
  document.getElementById('doArquiteta').value = projeto.arquiteta_responsavel || '';
  document.getElementById('doEmpresa').value = projeto.empresa_engenharia || '';
  document.getElementById('doModelo').checked = !!projeto.is_modelo;

  document.getElementById('anEtapa').innerHTML = '<option value="">Sem etapa vinculada</option>' +
    (etapas||[]).map(et => `<option value="${et.id}">${esc(et.nome)}</option>`).join('');
  document.getElementById('anTarefa').innerHTML = '<option value="">Sem tarefa vinculada</option>' +
    (tarefas||[]).map(t => `<option value="${t.id}">${esc(t.titulo)}</option>`).join('');

  renderPortalCliente(projeto);
  renderStatusDocumentosFinais(projeto);
}

function renderStatusDocumentosFinais(projeto){
  const elTermo = document.getElementById('statusTermoFinal');
  const elAut = document.getElementById('statusAutorizacaoImagem');
  if(!elTermo || !elAut) return;

  elTermo.textContent = projeto.termo_final_status==='assinado' ? `Assinado · ${fmtDataBR(projeto.termo_final_data)}` : 'Pendente';
  elTermo.style.color = projeto.termo_final_status==='assinado' ? 'var(--sage)' : 'var(--graphite)';
  document.getElementById('btnMarcarTermoFinal').style.display = projeto.termo_final_status==='assinado' ? 'none' : 'inline';

  elAut.textContent = projeto.autorizacao_imagem_status==='assinado' ? `Assinada · ${fmtDataBR(projeto.autorizacao_imagem_data)}` : 'Pendente';
  elAut.style.color = projeto.autorizacao_imagem_status==='assinado' ? 'var(--sage)' : 'var(--graphite)';
  document.getElementById('btnMarcarAutorizacaoImagem').style.display = projeto.autorizacao_imagem_status==='assinado' ? 'none' : 'inline';
}

function linkPortalCompleto(token){
  return new URL('portal.html', window.location.href).href + '?token=' + token;
}

function renderPortalCliente(projeto){
  const cont = document.getElementById('portalClienteStatus');
  if(!cont) return;
  if(projeto.portal_token){
    const link = linkPortalCompleto(projeto.portal_token);
    cont.innerHTML = `
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <input readonly value="${esc(link)}" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;font-size:12px;" onclick="this.select()" />
        <button class="btn-ghost" style="border:1px solid var(--line);border-radius:9px;font-size:12px;" onclick="copiarLinkPortal('${link}')">Copiar</button>
      </div>
      <div class="form-actions">
        <button class="btn" style="background:var(--alert);" onclick="revogarLinkPortal()">Revogar acesso</button>
        <button class="btn-ghost" onclick="gerarLinkPortal()">Gerar novo link</button>
      </div>`;
  } else {
    cont.innerHTML = `<button class="btn" onclick="gerarLinkPortal()">+ Gerar link do portal</button>`;
  }
}

async function gerarLinkPortal(){
  // 3.1 — gerar novo link desativa o link atual; pedir confirmação quando já houver um.
  const temLinkAtual = !!document.querySelector('#portalClienteStatus input');
  if(temLinkAtual && !confirm('Isso desativa o link atual — quem tiver ele não conseguirá mais acessar. Gerar um novo link?')) return;
  const token = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
  const resultado = await sb.from('projetos').update({ portal_token: token }).eq('id', projetoAtualId);
  if(checarErro(resultado, 'gerar link do portal')) return;
  loadProjetoDetalhe(projetoAtualId);
}
async function revogarLinkPortal(){
  if(!confirm('Isso desativa o link atual — quem tiver ele não conseguirá mais acessar. Continuar?')) return;
  const resultado = await sb.from('projetos').update({ portal_token: null }).eq('id', projetoAtualId);
  if(checarErro(resultado, 'revogar link do portal')) return;
  loadProjetoDetalhe(projetoAtualId);
}
function copiarLinkPortal(link){
  navigator.clipboard.writeText(link).then(() => alert('Link copiado!'));
}

async function atualizarStatusProjeto(status){
  const r = await sb.from('projetos').update({ status }).eq('id', projetoAtualId);
  if(checarErro(r, 'atualizar status do projeto')) return;
}
async function excluirProjetoAtual(){
  if(!confirm('Excluir este projeto? Isso apaga etapas, tarefas e financeiro dele.')) return;
  const resultado = await sb.from('projetos').delete().eq('id', projetoAtualId);
  if(checarErro(resultado, 'excluir projeto')) return;
  navigate('projetos');
}

/* ---- Etapas ---- */
async function adicionarEtapa(e){
  e.preventDefault();
  const nome = document.getElementById('etNome').value.trim();
  if(!nome) return;
  // 1.5 — não deixa cadastrar a etapa com o fim antes do início.
  const etInicio = document.getElementById('etDataInicio').value || null;
  const etFim = document.getElementById('etDataFim').value || null;
  if(fimAntesDoInicio(etInicio, etFim)){ alert('A data de fim da etapa não pode ser anterior à data de início.'); return; }
  const resultado = await sb.from('etapas').insert({
    projeto_id: projetoAtualId,
    nome,
    ordem: 0,
    data_inicio: etInicio,
    data_fim: etFim,
    responsavel_id: document.getElementById('etResponsavel').value || null,
    prioridade: document.getElementById('etPrioridade').value,
    bloqueado_por: document.getElementById('etBloqueadaPor').value || null,
    resumo: document.getElementById('etResumo').value.trim() || null,
    tarefas_modelo: document.getElementById('etTarefasModelo').value.trim() || null,
    horas_projetadas: document.getElementById('etHorasProjetadas').value.trim() ? parseValorBR(document.getElementById('etHorasProjetadas').value) : null,
  });
  if(checarErro(resultado, 'adicionar etapa')) return;
  e.target.reset();
  loadProjetoDetalhe(projetoAtualId);
}
async function alternarEtapaStatus(id, statusAtual){
  const proximo = statusAtual==='pendente' ? 'em_andamento' : statusAtual==='em_andamento' ? 'concluida' : 'pendente';
  // 1.6 — concluir (ou reabrir) uma etapa tem efeito em cadeia: libera as
  // etapas que dependem dela e cria as tarefas-modelo. Pede confirmação.
  if(proximo === 'concluida' || statusAtual === 'concluida'){
    const etapa = (window._etapasProjeto||[]).find(et => et.id === id);
    const nomeEtapa = etapa?.nome || 'essa etapa';
    const texto = proximo === 'concluida'
      ? `Concluir "${nomeEtapa}"?\n\nAs etapas que dependem dela passam para "em andamento" e as tarefas-modelo dela são criadas.`
      : `Voltar "${nomeEtapa}" para pendente?\n\nO que já foi liberado ou criado quando ela foi concluída não volta atrás.`;
    if(!confirm(texto)) return;
  }
  const resultado = await sb.from('etapas').update({ status: proximo }).eq('id', id);
  if(checarErro(resultado, 'atualizar etapa')) return;
  if(proximo === 'concluida'){
    await executarAutomacaoEtapa(id);
  }
  loadProjetoDetalhe(projetoAtualId);
}

/* Quando uma etapa é concluída: libera (vira "em andamento") toda etapa que
   dependia dela, e se essa etapa liberada tiver tarefas-modelo cadastradas
   e ainda não geradas, cria essas tarefas automaticamente. */
async function executarAutomacaoEtapa(etapaConcluidaId){
  const { data: dependentes } = await sb
    .from('etapas')
    .select('id,status,tarefas_modelo,tarefas_geradas,projeto_id')
    .eq('bloqueado_por', etapaConcluidaId);

  for(const etapa of (dependentes||[])){
    if(etapa.status === 'pendente'){
      await sb.from('etapas').update({ status: 'em_andamento' }).eq('id', etapa.id);
    }
    if(etapa.tarefas_modelo && !etapa.tarefas_geradas){
      const titulos = etapa.tarefas_modelo.split('\n').map(t => t.trim()).filter(Boolean);
      if(titulos.length > 0){
        await sb.from('tarefas').insert(titulos.map(titulo => ({
          projeto_id: etapa.projeto_id,
          etapa_id: etapa.id,
          titulo,
        })));
        await sb.from('etapas').update({ tarefas_geradas: true }).eq('id', etapa.id);
      }
    }
  }
}

async function excluirEtapa(id){
  await excluirComConfirmacao('etapas', id, 'essa etapa e todo o checklist dela', () => loadProjetoDetalhe(projetoAtualId));
}
async function marcarTermoAssinado(id){
  const r = await sb.from('etapas').update({ termo_status:'assinado', termo_assinado_em: new Date().toISOString() }).eq('id', id);
  if(checarErro(r, 'marcar termo assinado')) return;
  loadProjetoDetalhe(projetoAtualId);
}
async function abrirTermoEtapa(etapaId){
  const { data: et } = await sb.from('etapas').select('*').eq('id', etapaId).single();
  if(!et) return;
  const base = await dadosBaseParaTermo();
  const { data: tarefasEtapa } = await sb.from('tarefas').select('titulo').eq('etapa_id', etapaId).eq('status','concluida').order('criado_em');
  const entregas = (tarefasEtapa||[]).map(t => t.titulo);
  const dataEntrega = et.data_fim ? fmtDataBR(et.data_fim) : new Date().toLocaleDateString('pt-BR');
  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`Termo de Entrega e Aprovação — ${esc(et.nome)}`, `      <h1>Termo de Entrega e Aprovação de Etapa</h1>
      <p><strong>Projeto:</strong> ${esc(dadosProjetoAtual?.nome||'')}</p>
      <p><strong>Etapa:</strong> ${esc(et.nome)}</p>
      <p><strong>Contrato nº:</strong> ${esc(base.numero || '____')} &nbsp;·&nbsp; <strong>Cliente:</strong> ${esc(base.clienteNome || dadosProjetoAtual?.clientes?.nome_completo || '')} &nbsp;·&nbsp; <strong>CPF:</strong> ${esc(base.clienteCpf || '____')}</p>
      <p>Declaro, para os devidos fins, que a etapa acima foi apresentada e entregue pela SAMI Arquitetura, e que o(a) cliente teve a oportunidade de revisar e aprovar o conteúdo apresentado nesta fase do projeto.</p>
      ${entregas.length ? `<h2>Entregue nesta etapa</h2><ul>${entregas.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      <p>Este documento formaliza a aprovação da etapa citada, servindo como registro de anuência para prosseguimento do projeto.</p>
      <p style="margin-top:30px;">${esc(cidadeDocumento())}, ${dataEntrega}.</p>
      <div class="assinatura">Assinatura do cliente<br>${esc(base.clienteNome || '')}</div>
      ${assinaturaEscritorioHTML()}
    `, `p{font-size:14px;text-align:justify;}li{font-size:14px;line-height:1.7;}
.assinatura{margin-top:70px;border-top:1px solid #999;width:340px;padding-top:8px;font-size:13px;text-align:center;margin-left:auto;margin-right:auto;}`));
  janela.document.close();
}

/* ================= QUADRO DE TAREFAS DO PROJETO (estilo Trello) =================
   Aba "Tarefas" dentro de cada projeto. Um cartão = uma tarefa (tabela tarefas), com
   responsáveis, etapa, ambiente, prazo, observação e uma lista de itens dentro dele.
   Os itens antigos de checklist (etapa + ambiente) aparecem agrupados em "pilhas". */
const QUADRO_STATUS = [
  { status:'pendente', label:'A fazer', dot:'pendente' },
  { status:'em_andamento', label:'Fazendo', dot:'andamento' },
  { status:'concluida', label:'Feito', dot:'concluida' },
];
// 2.6 — prioridade da tarefa. Campo novo no banco (ver prioridade-tarefas.sql);
// sem o SQL, o valor fica 'normal' na tela e não quebra o que já existe.
const PRIORIDADE_TAREFA = [
  { valor:'baixa', label:'Baixa' },
  { valor:'normal', label:'Normal' },
  { valor:'alta', label:'Alta' },
  { valor:'urgente', label:'Urgente' },
];
const PRIORIDADE_LABEL = { baixa:'Baixa', normal:'Normal', alta:'Alta', urgente:'Urgente' };
function prioridadeDe(t){ return PRIORIDADE_LABEL[t.prioridade] ? t.prioridade : 'normal'; }
function prioridadeEtiqueta(t){
  const p = prioridadeDe(t);
  if(p === 'normal') return '';
  return `<span class="qd-etiq qd-etiq-prio-${p}">${PRIORIDADE_LABEL[p]}</span>`;
}
const QUADRO_CORES = ['#AC7455','#5C6E5A','#7A5C8E','#4A7A8C','#9C6B4F','#8B3A2B','#3E4A3E'];
const QUADRO_FEITOS_VISIVEIS = 8;

let quadro = { projetoId:null, schema:true, tarefas:[], resp:new Map(), etapas:[], ambientes:[], equipe:[] };
let quadroVisao = 'andamento';              // 'andamento' | 'etapa' | 'ambiente'
let quadroFiltro = { etapa:'', ambiente:'', pessoa:'' };
let quadroPilhasAbertas = new Set();
let quadroTodosFeitos = false;
let _qdArrastando = null;
let _qdAdicionando = false;

/* O SQL 43 (observação, marca de cartão e itens do cartão) pode ainda não ter sido rodado.
   Descobre uma vez por sessão; sem ele o quadro funciona, só sem esses extras. */
async function temSchema43(){
  if(window._s43 === undefined){
    const [a, b] = await Promise.all([
      sb.from('tarefas').select('cartao,observacao').limit(1),
      sb.from('tarefa_itens').select('id').limit(1),
    ]);
    window._s43 = !a.error && !b.error;
  }
  return window._s43;
}
function quadroCampos(schema){
  return 'id,titulo,status,terceirizado,prazo,data_inicio,etapa_id,ambiente_id,ordem_manual,concluida_em,criado_em,prioridade' +
    (schema ? ',cartao,observacao,tarefa_itens(id,feito)' : '');
}
function quadroNormalizar(t){
  const etapa = (quadro.etapas||[]).find(e => e.id === t.etapa_id);
  const n = { ...t, cartao: !!t.cartao, itens: t.tarefa_itens || t.itens || [] };
  delete n.tarefa_itens;
  n.prazo_herdado = false;
  if(!n.prazo && etapa && etapa.data_fim){ n.prazo = etapa.data_fim; n.prazo_herdado = true; }
  return n;
}

async function loadQuadroProjeto(){
  if(!projetoAtualId) return;
  const pid = projetoAtualId;
  if(quadro.projetoId !== pid){
    quadroFiltro = { etapa:'', ambiente:'', pessoa:'' };
    quadroPilhasAbertas = new Set();
    quadroTodosFeitos = false;
    quadro = { ...quadro, projetoId: null, tarefas: [] };
    const cont = document.getElementById('quadroProjeto');
    if(cont) cont.innerHTML = '<p class="muted">Carregando tarefas...</p>';
  }
  const schema = await temSchema43();
  const [rt, rr, re, ra, rq] = await Promise.all([
    sb.from('tarefas').select(quadroCampos(schema)).eq('projeto_id', pid).eq('arquivada', false)
      .order('ordem_manual',{ascending:true,nullsFirst:false}).order('criado_em',{ascending:true}),
    sb.from('tarefas_responsaveis').select('tarefa_id,equipe_id'),
    sb.from('etapas').select('id,nome,data_fim').eq('projeto_id', pid).order('ordem'),
    sb.from('ambientes').select('id,nome').eq('projeto_id', pid).order('ordem'),
    sb.from('equipe').select('id,nome').eq('ativo', true).order('nome'),
  ]);
  if(projetoAtualId !== pid) return;   // trocou de projeto enquanto carregava
  if(checarErro(rt, 'carregar tarefas do projeto')) return;

  const resp = new Map();
  (rr.data||[]).forEach(r => {
    const lista = resp.get(r.tarefa_id) || [];
    lista.push(r.equipe_id);
    resp.set(r.tarefa_id, lista);
  });
  quadro = { projetoId: pid, schema, tarefas: [], resp, etapas: re.data||[], ambientes: ra.data||[], equipe: rq.data||[] };
  quadro.tarefas = (rt.data||[]).map(quadroNormalizar);
  // 2.3 — os grupos de A fazer abrem por padrão; os outros começam fechados.
  // A chave é a mesma usada em renderQuadro: coluna | etapa | ambiente.
  quadroPilhasAbertas = new Set();
  quadro.tarefas.forEach(t => {
    if(!t.cartao && t.etapa_id && t.status !== 'em_andamento' && t.status !== 'concluida'){
      quadroPilhasAbertas.add(`pendente|${t.etapa_id}|${t.ambiente_id||''}`);
    }
  });
  renderQuadro();
}

/* ---- Colunas, filtros e agrupamento ---- */
function quadroColunas(){
  if(quadroVisao === 'etapa'){
    let cols = [...quadro.etapas.map(e => ({ chave:'e:'+e.id, nome:e.nome, tipo:'etapa', valor:e.id })),
                { chave:'e:_', nome:'Sem etapa', tipo:'etapa', valor:null }];
    if(quadroFiltro.etapa) cols = cols.filter(c => c.chave === 'e:' + (quadroFiltro.etapa==='_sem' ? '_' : quadroFiltro.etapa));
    return cols;
  }
  if(quadroVisao === 'ambiente'){
    let cols = [...quadro.ambientes.map(a => ({ chave:'a:'+a.id, nome:a.nome, tipo:'ambiente', valor:a.id })),
                { chave:'a:_', nome:'Sem ambiente', tipo:'ambiente', valor:null }];
    if(quadroFiltro.ambiente) cols = cols.filter(c => c.chave === 'a:' + (quadroFiltro.ambiente==='_sem' ? '_' : quadroFiltro.ambiente));
    return cols;
  }
  return QUADRO_STATUS.map(s => ({ chave:s.status, nome:s.label, tipo:'status', valor:s.status, dot:s.dot }));
}
function quadroChaveColuna(t){
  if(quadroVisao === 'etapa') return 'e:' + (t.etapa_id || '_');
  if(quadroVisao === 'ambiente') return 'a:' + (t.ambiente_id || '_');
  return (t.status === 'em_andamento' || t.status === 'concluida') ? t.status : 'pendente';
}
function quadroTarefasFiltradas(){
  const f = quadroFiltro;
  return quadro.tarefas.filter(t =>
    (!f.etapa || (f.etapa==='_sem' ? !t.etapa_id : t.etapa_id === f.etapa)) &&
    (!f.ambiente || (f.ambiente==='_sem' ? !t.ambiente_id : t.ambiente_id === f.ambiente)) &&
    (!f.pessoa || (quadro.resp.get(t.id)||[]).includes(f.pessoa))
  );
}
function quadroReordenar(){
  quadro.tarefas.sort((a,b) => {
    const x = a.ordem_manual, y = b.ordem_manual;
    if(x == null && y != null) return 1;
    if(x != null && y == null) return -1;
    if(x !== y && x != null) return x - y;
    return String(a.criado_em||'').localeCompare(String(b.criado_em||''));
  });
}
function quadroIniciais(nome){
  const p = String(nome||'').trim().split(/\s+/).filter(Boolean);
  return ((p[0]||'')[0] || '?').toUpperCase() + ((p.length > 1 ? p[p.length-1][0] : '') || '').toUpperCase();
}
function quadroCorEtapa(etapaId){
  const i = quadro.etapas.findIndex(e => e.id === etapaId);
  return QUADRO_CORES[(i < 0 ? 0 : i) % QUADRO_CORES.length];
}

/* ---- Desenho ---- */
function quadroCartaoHTML(t, hoje){
  const feito = t.status === 'concluida';
  const atrasada = !feito && t.prazo && new Date(t.prazo+'T00:00:00') < hoje;
  const etapa = quadro.etapas.find(e => e.id === t.etapa_id);
  const amb = quadro.ambientes.find(a => a.id === t.ambiente_id);
  const respIds = quadro.resp.get(t.id) || [];
  const nomes = respIds.map(id => (quadro.equipe.find(m => m.id === id) || {}).nome).filter(Boolean);
  const itens = t.itens || [];
  const itensFeitos = itens.filter(i => i.feito).length;
  const cor = etapa ? quadroCorEtapa(etapa.id) : null;
  const etiquetas = [
    (etapa && quadroVisao !== 'etapa') ? `<span class="qd-etiq" style="background:${cor}22;color:${cor};">${esc(etapa.nome)}</span>` : '',
    (amb && quadroVisao !== 'ambiente') ? `<span class="qd-etiq qd-etiq-amb">${esc(amb.nome)}</span>` : '',
    t.status === 'em_andamento' && quadroVisao !== 'andamento' ? '<span class="qd-etiq qd-etiq-fazendo">Fazendo</span>' : '',
    prioridadeEtiqueta(t),
    t.terceirizado ? '<span class="qd-etiq qd-etiq-amb">Terceirizado</span>' : '',
  ].join('');
  const rodape = [
    t.prazo ? `<span class="${atrasada?'qd-atraso':''}" title="${t.prazo_herdado?'Prazo da etapa':'Prazo'}">${fmtDataBR(t.prazo)}${t.prazo_herdado?' <span style="opacity:.6;">(etapa)</span>':''}</span>` : '',
    itens.length ? `<span class="${itensFeitos===itens.length?'qd-ok':''}" title="Itens do cartão">☑ ${itensFeitos}/${itens.length}</span>` : '',
    t.observacao ? '<span title="Tem observação">≡</span>' : '',
  ].filter(Boolean).join('');
  const avatares = nomes.slice(0,3).map(n => `<span class="qd-avatar" title="${esc(n)}">${esc(quadroIniciais(n))}</span>`).join('') +
    (nomes.length > 3 ? `<span class="qd-avatar">+${nomes.length-3}</span>` : '');
  return `<div class="qd-card${feito?' feito':''}${atrasada?' atrasada':''}" draggable="true" data-id="${t.id}"
      ondragstart="quadroDragStart(event,'${t.id}')" ondragend="quadroDragEnd(event)" onclick="abrirModalEditarTarefa('${t.id}')">
    <div class="qd-linha">
      <button type="button" class="qd-check${feito?' on':''}" title="${feito?'Marcar como não feito':'Marcar como feito'}" onclick="event.stopPropagation();quadroAlternarFeito('${t.id}')">✓</button>
      <p class="qd-titulo">${esc(t.titulo)}</p>
    </div>
    ${etiquetas ? `<div class="qd-etiquetas">${etiquetas}</div>` : ''}
    ${(rodape || avatares) ? `<div class="qd-rodape">${rodape}<span class="qd-avatares">${avatares}</span></div>` : ''}
  </div>`;
}

function quadroPilhaHTML(chave, itens){
  const aberta = quadroPilhasAbertas.has(chave);
  const t0 = itens[0];
  const etapa = quadro.etapas.find(e => e.id === t0.etapa_id);
  const amb = quadro.ambientes.find(a => a.id === t0.ambiente_id);
  // 2.4 — rótulo legível, com Ambiente e Etapa por extenso, para diferenciar
  // tarefas com o mesmo nome em ambientes/etapas diferentes.
  const titulo = `Ambiente: ${amb ? amb.nome : 'Geral'} · Etapa: ${etapa ? etapa.nome : 'Sem etapa'}`;
  const feitos = itens.filter(i => i.status === 'concluida').length;
  // 2.3 — mesmo fechado, o grupo mostra quantas concluídas e o próximo vencimento.
  const proximos = itens.filter(i => i.status !== 'concluida' && i.prazo).map(i => i.prazo).sort();
  const prox = proximos.length ? proximos[0] : null;
  const ids = itens.map(i => i.id).join(',');
  return `<div class="qd-pilha${aberta?' aberta':''}">
    <button type="button" class="qd-pilha-cab" onclick="quadroAlternarPilha('${esc(chave)}')">
      <span class="qd-seta">${aberta?'▾':'▸'}</span>
      <span class="qd-pilha-titulo">${esc(titulo)}</span>
      <span class="qd-pilha-qtd">${feitos} de ${itens.length} concluídas${prox ? ` · próx. ${fmtDataBR(prox)}` : ''}</span>
    </button>
    ${aberta ? `<div class="qd-pilha-corpo">
      ${itens.map(i => `<div class="qd-pilha-item">
        <input type="checkbox" ${i.status==='concluida'?'checked':''} onchange="quadroAlternarFeito('${i.id}')" />
        <span class="${i.status==='concluida'?'done':''}" title="Clique para marcar/desmarcar" onclick="quadroAlternarFeito('${i.id}')">${esc(i.titulo)}</span>
        <button type="button" class="qd-pilha-editar" title="Editar" onclick="event.stopPropagation();abrirModalEditarTarefa('${i.id}')">✎</button>
      </div>`).join('')}
      <button type="button" class="btn-ghost qd-pilha-acao" onclick="quadroDesempilhar('${ids}')">virar cartões separados</button>
    </div>` : ''}
  </div>`;
}

function renderQuadro(){
  const cont = document.getElementById('quadroProjeto');
  if(!cont) return;
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const cols = quadroColunas();
  const tarefas = quadroTarefasFiltradas();

  // preserva o que estava sendo digitado e onde estava o cursor
  const rascunhos = {};
  cont.querySelectorAll('.qd-add textarea').forEach(ta => { if(ta.value) rascunhos[ta.dataset.col] = ta.value; });
  const colFocada = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.col : null;
  const rolagemAntes = (cont.querySelector('.qd-board') || {}).scrollLeft || 0;   // no celular, não volta pra primeira coluna a cada mudança

  const opcoes = (lista, valor, vazio, semLabel) =>
    `<option value="">${vazio}</option>` +
    (semLabel ? `<option value="_sem" ${valor==='_sem'?'selected':''}>${semLabel}</option>` : '') +
    lista.map(x => `<option value="${x.id}" ${valor===x.id?'selected':''}>${esc(x.nome)}</option>`).join('');

  const colunasHTML = cols.map(col => {
    let daColuna = tarefas.filter(t => quadroChaveColuna(t) === col.chave);
    const ehFeito = col.tipo === 'status' && col.valor === 'concluida';
    if(ehFeito) daColuna = daColuna.slice().sort((a,b) => String(b.concluida_em||b.criado_em||'').localeCompare(String(a.concluida_em||a.criado_em||'')));
    const cartoes = daColuna.filter(t => t.cartao || !t.etapa_id);
    const antigos = daColuna.filter(t => !t.cartao && t.etapa_id);

    let visiveis = cartoes, ocultos = 0;
    if(ehFeito && !quadroTodosFeitos && cartoes.length > QUADRO_FEITOS_VISIVEIS){
      visiveis = cartoes.slice(0, QUADRO_FEITOS_VISIVEIS);
      ocultos = cartoes.length - QUADRO_FEITOS_VISIVEIS;
    }
    const pilhas = new Map();
    antigos.forEach(t => {
      const k = `${col.chave}|${t.etapa_id}|${t.ambiente_id||''}`;
      if(!pilhas.has(k)) pilhas.set(k, []);
      pilhas.get(k).push(t);
    });

    // 2.3 / 2.4 — cada coluna mostra quantas concluídas e o próximo vencimento.
    // Nas visões por Etapa/Ambiente, o nome da coluna também vem por extenso.
    const feitosCol = daColuna.filter(t => t.status === 'concluida').length;
    const proximosCol = daColuna.filter(t => t.status !== 'concluida' && t.prazo).map(t => t.prazo).sort();
    const proxCol = proximosCol.length ? proximosCol[0] : null;
    const nomeCol = col.tipo === 'etapa' ? `Etapa: ${col.nome}` : col.tipo === 'ambiente' ? `Ambiente: ${col.nome}` : col.nome;
    return `<div class="qd-col" data-col="${col.chave}" ondragover="quadroDragOver(event,this)" ondragleave="this.classList.remove('drag-over')" ondrop="quadroDrop(event,'${col.chave}',this)">
      <div class="col-header">
        ${col.dot ? `<span class="col-dot ${col.dot}"></span>` : ''}
        <p class="col-label">${esc(nomeCol)}</p>
        <span class="col-count">${daColuna.length}</span>
      </div>
      <p class="qd-col-sub">${feitosCol} de ${daColuna.length} concluídas${proxCol ? ` · próx. ${fmtDataBR(proxCol)}` : ''}</p>
      ${ehFeito ? `<p class="qd-col-sub">Mostrando concluídas dos últimos ${DIAS_MOSTRAR_CONCLUIDAS} dias — <button type="button" class="btn-ghost" style="font-size:11.5px;padding:0;" onclick="abrirTarefasArquivadas()">ver arquivadas</button></p>` : ''}
      <div class="qd-lista">
        ${visiveis.map(t => quadroCartaoHTML(t, hoje)).join('')}
        ${ocultos ? `<button type="button" class="btn-ghost qd-mais" onclick="quadroTodosFeitos=true;renderQuadro()">ver mais ${ocultos} feito${ocultos>1?'s':''}</button>` : ''}
        ${(ehFeito && quadroTodosFeitos && cartoes.length > QUADRO_FEITOS_VISIVEIS) ? `<button type="button" class="btn-ghost qd-mais" onclick="quadroTodosFeitos=false;renderQuadro()">mostrar menos</button>` : ''}
        ${Array.from(pilhas.entries()).map(([k, itens]) => quadroPilhaHTML(k, itens)).join('')}
      </div>
      <div class="qd-add">
        <textarea data-col="${col.chave}" rows="1" placeholder="+ Adicionar cartão" oninput="this.style.height='auto';this.style.height=this.scrollHeight+'px'" onkeydown="quadroTecla(event,'${col.chave}')"></textarea>
      </div>
    </div>`;
  }).join('');

  const total = quadro.tarefas.length;
  cont.innerHTML = `
    ${quadro.schema ? '' : `<div class="qd-aviso">Falta rodar o <b>atualizacao-schema-43.sql</b> no Supabase para ativar observação e lista de itens dentro do cartão. O quadro já funciona sem isso.</div>`}
    <div class="qd-barra" style="align-items:flex-end;">
      <div style="display:flex;flex-direction:column;">
        <span class="label" style="margin:0 0 4px;">Agrupar por:</span>
        <div class="qd-seg">
          <button type="button" class="${quadroVisao==='andamento'?'on':''}" onclick="quadroTrocarVisao('andamento')">Andamento</button>
          <button type="button" class="${quadroVisao==='etapa'?'on':''}" onclick="quadroTrocarVisao('etapa')">Etapa</button>
          <button type="button" class="${quadroVisao==='ambiente'?'on':''}" onclick="quadroTrocarVisao('ambiente')">Ambiente</button>
        </div>
      </div>
      <select class="qd-filtro" onchange="quadroFiltrar('etapa',this.value)">${opcoes(quadro.etapas, quadroFiltro.etapa, 'Todas as etapas', 'Sem etapa')}</select>
      <select class="qd-filtro" onchange="quadroFiltrar('ambiente',this.value)">${opcoes(quadro.ambientes, quadroFiltro.ambiente, 'Todos os ambientes', 'Sem ambiente')}</select>
      <select class="qd-filtro" onchange="quadroFiltrar('pessoa',this.value)">${opcoes(quadro.equipe, quadroFiltro.pessoa, 'Todas as pessoas')}</select>
      ${(quadroFiltro.etapa||quadroFiltro.ambiente||quadroFiltro.pessoa) ? '<button type="button" class="btn-ghost" style="font-size:12px;" onclick="quadroLimparFiltros()">limpar filtros</button>' : ''}
    </div>
    ${total === 0 ? '<p class="muted" style="margin:0 0 14px;">Nenhuma tarefa ainda. Digite embaixo de uma coluna e aperte Enter para criar a primeira.</p>' : ''}
    <div class="qd-board">${colunasHTML}</div>`;

  const boardNovo = cont.querySelector('.qd-board');
  if(boardNovo && rolagemAntes) boardNovo.scrollLeft = rolagemAntes;
  cont.querySelectorAll('.qd-add textarea').forEach(ta => {
    if(rascunhos[ta.dataset.col]) ta.value = rascunhos[ta.dataset.col];
    if(colFocada && ta.dataset.col === colFocada) ta.focus();
  });
}

function quadroTrocarVisao(v){ quadroVisao = v; renderQuadro(); }
function quadroFiltrar(campo, valor){ quadroFiltro[campo] = valor; renderQuadro(); }
function quadroLimparFiltros(){ quadroFiltro = { etapa:'', ambiente:'', pessoa:'' }; renderQuadro(); }
function quadroAlternarPilha(chave){
  if(quadroPilhasAbertas.has(chave)) quadroPilhasAbertas.delete(chave); else quadroPilhasAbertas.add(chave);
  renderQuadro();
}
function quadroVerEtapa(etapaId){
  quadroFiltro = { etapa: etapaId, ambiente:'', pessoa:'' };
  quadroVisao = 'andamento';
  trocarAbaProjeto('tarefas');
}

/* ---- Aplicar mudança no que está na tela e avisar as outras telas ---- */
function quadroAplicarLocal(id, campos){
  const t = quadro.tarefas.find(x => x.id === id);
  if(t){
    Object.assign(t, campos);
    if('etapa_id' in campos || 'prazo' in campos){
      const n = quadroNormalizar({ ...t, prazo: ('prazo' in campos) ? campos.prazo : (t.prazo_herdado ? null : t.prazo) });
      Object.assign(t, { prazo: n.prazo, prazo_herdado: n.prazo_herdado });
    }
    quadroReordenar();
    renderQuadro();
  }
  window._quadroSujo = true;
}

async function quadroAlternarFeito(id){
  const t = quadro.tarefas.find(x => x.id === id);
  if(!t) return;
  const feito = t.status === 'concluida';
  const mud = feito ? { status:'pendente', concluida_em:null } : { status:'concluida', concluida_em:new Date().toISOString() };
  quadroAplicarLocal(id, mud);
  const r = await sb.from('tarefas').update(mud).eq('id', id);
  if(checarErro(r, 'marcar tarefa')) loadQuadroProjeto();
}

/* ---- Adicionar cartões (digita e Enter; colar várias linhas cria vários cartões) ---- */
function quadroTecla(e, chave){
  const ta = e.target;
  if(e.key === 'Enter' && !e.shiftKey){
    e.preventDefault();
    const texto = ta.value;
    ta.value = '';
    quadroAdicionar(chave, texto).then(ok => { if(!ok) { const ta2 = document.querySelector(`.qd-add textarea[data-col="${chave}"]`); if(ta2 && !ta2.value) ta2.value = texto; } });
  } else if(e.key === 'Escape'){
    ta.value = '';
    ta.blur();
  }
}

async function quadroAdicionar(chave, texto){
  const titulos = String(texto||'').split(/\n+/).map(s => s.trim()).filter(Boolean);
  if(titulos.length === 0 || _qdAdicionando) return false;
  const col = quadroColunas().find(c => c.chave === chave);
  if(!col) return false;
  _qdAdicionando = true;
  try {
    const base = { projeto_id: quadro.projetoId };
    if(quadro.schema) base.cartao = true;
    if(col.tipo === 'status'){
      base.status = col.valor;
      if(col.valor === 'concluida') base.concluida_em = new Date().toISOString();
    }
    if(col.tipo === 'etapa') base.etapa_id = col.valor;
    if(col.tipo === 'ambiente') base.ambiente_id = col.valor;
    if(base.etapa_id === undefined && quadroFiltro.etapa && quadroFiltro.etapa !== '_sem') base.etapa_id = quadroFiltro.etapa;
    if(base.ambiente_id === undefined && quadroFiltro.ambiente && quadroFiltro.ambiente !== '_sem') base.ambiente_id = quadroFiltro.ambiente;

    // vai pro fim da coluna; se algum cartão ainda não tem ordem, numera a coluna antes
    const daColuna = quadro.tarefas.filter(t => quadroChaveColuna(t) === chave && (t.cartao || !t.etapa_id));
    const escritasOrdem = [];
    let ordem = 0;
    if(daColuna.some(t => t.ordem_manual == null)){
      daColuna.forEach((t, i) => { t.ordem_manual = (i+1) * 100; escritasOrdem.push(sb.from('tarefas').update({ ordem_manual: t.ordem_manual }).eq('id', t.id)); });
      ordem = daColuna.length * 100;
    } else if(daColuna.length){
      ordem = Math.max(...daColuna.map(t => t.ordem_manual));
    }
    const linhas = titulos.map(titulo => ({ ...base, titulo, ordem_manual: (ordem += 100) }));

    const r = await sb.from('tarefas').insert(linhas).select(quadroCampos(quadro.schema));
    if(checarErro(r, 'adicionar cartão')) return false;
    const novas = (r.data||[]).map(quadroNormalizar);

    if(quadroFiltro.pessoa && novas.length){
      const rr = await sb.from('tarefas_responsaveis').insert(novas.map(n => ({ tarefa_id: n.id, equipe_id: quadroFiltro.pessoa })));
      if(!checarErro(rr, 'definir responsável')) novas.forEach(n => quadro.resp.set(n.id, [quadroFiltro.pessoa]));
    }
    quadro.tarefas.push(...novas);
    quadroReordenar();
    window._quadroSujo = true;
    renderQuadro();
    const ta = document.querySelector(`.qd-add textarea[data-col="${chave}"]`);
    if(ta) ta.focus();
    await Promise.all(escritasOrdem);
    return true;
  } finally {
    _qdAdicionando = false;
  }
}

/* ---- Arrastar entre colunas e reordenar ---- */
function quadroDragStart(e, id){
  _qdArrastando = id;
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', id); } catch(_) {}   // o Firefox só começa a arrastar se houver dado
  e.currentTarget.classList.add('dragging');
}
function quadroDragEnd(e){
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.qd-card.drop-marca').forEach(el => el.classList.remove('drop-marca'));
  document.querySelectorAll('.qd-col.drag-over').forEach(el => el.classList.remove('drag-over'));
  _qdArrastando = null;
}
function quadroCartaoSobPonteiro(col, y){
  const cards = [...col.querySelectorAll('.qd-card[data-id]:not(.dragging)')];
  for(const c of cards){
    const caixa = c.getBoundingClientRect();
    if(y < caixa.top + caixa.height/2) return c;
  }
  return null;
}
function quadroDragOver(e, col){
  if(!_qdArrastando) return;
  e.preventDefault();
  col.classList.add('drag-over');
  document.querySelectorAll('.qd-card.drop-marca').forEach(el => el.classList.remove('drop-marca'));
  const alvo = quadroCartaoSobPonteiro(col, e.clientY);
  if(alvo) alvo.classList.add('drop-marca');
}
async function quadroDrop(e, chave, col){
  e.preventDefault();
  col.classList.remove('drag-over');
  document.querySelectorAll('.qd-card.drop-marca').forEach(el => el.classList.remove('drop-marca'));
  const id = _qdArrastando;
  _qdArrastando = null;
  if(!id) return;
  const t = quadro.tarefas.find(x => x.id === id);
  const colDef = quadroColunas().find(c => c.chave === chave);
  if(!t || !colDef) return;

  // nova posição dentro da coluna
  const alvo = quadroCartaoSobPonteiro(col, e.clientY);
  const ids = [...col.querySelectorAll('.qd-card[data-id]')].map(c => c.dataset.id).filter(x => x !== id);
  const pos = alvo ? ids.indexOf(alvo.dataset.id) : ids.length;
  ids.splice(pos < 0 ? ids.length : pos, 0, id);

  // o que muda no cartão arrastado, conforme a coluna de destino
  let mudCartao = {};
  if(colDef.tipo === 'status' && t.status !== colDef.valor){
    mudCartao = { status: colDef.valor, concluida_em: colDef.valor === 'concluida' ? new Date().toISOString() : null };
  }
  if(colDef.tipo === 'etapa' && (t.etapa_id || null) !== colDef.valor) mudCartao = { etapa_id: colDef.valor };
  if(colDef.tipo === 'ambiente' && (t.ambiente_id || null) !== colDef.valor) mudCartao = { ambiente_id: colDef.valor };

  const escritas = [];
  ids.forEach((tid, i) => {
    const x = quadro.tarefas.find(y => y.id === tid);
    if(!x) return;
    const mud = {};
    if(x.ordem_manual !== (i+1) * 100) mud.ordem_manual = (i+1) * 100;
    if(tid === id) Object.assign(mud, mudCartao);
    if(Object.keys(mud).length === 0) return;
    escritas.push({ tid, mud });
  });
  if(escritas.length === 0) return;

  // já mostra na tela; grava em seguida
  escritas.forEach(w => {
    const x = quadro.tarefas.find(y => y.id === w.tid);
    Object.assign(x, w.mud);
  });
  if('etapa_id' in mudCartao){ const n = quadroNormalizar({ ...t, prazo: t.prazo_herdado ? null : t.prazo }); t.prazo = n.prazo; t.prazo_herdado = n.prazo_herdado; }
  quadroReordenar();
  window._quadroSujo = true;
  renderQuadro();

  const resultados = await Promise.all(escritas.map(w => sb.from('tarefas').update(w.mud).eq('id', w.tid)));
  const falhou = resultados.find(r => r && r.error);
  if(falhou){ checarErro(falhou, 'mover cartão'); loadQuadroProjeto(); }
}

async function quadroDesempilhar(idsTexto){
  const ids = String(idsTexto).split(',').filter(Boolean);
  if(ids.length === 0) return;
  ids.forEach(id => { const t = quadro.tarefas.find(x => x.id === id); if(t) t.cartao = true; });
  window._quadroSujo = true;
  renderQuadro();
  if(!quadro.schema){ loadQuadroProjeto(); return; }
  const r = await sb.from('tarefas').update({ cartao: true }).in('id', ids);
  if(checarErro(r, 'separar cartões')) loadQuadroProjeto();
}

/* ================= JANELA DO CARTÃO (substitui a antiga "editar tarefa") =================
   Salva sozinha a cada mudança. Funciona a partir do quadro do projeto, do Kanban geral
   e das listas das etapas. */
async function abrirModalEditarTarefa(tarefaId){
  const schema = await temSchema43();
  const aberto = !document.getElementById('modalEditar').classList.contains('hidden');
  const hintTarefa = (quadro.tarefas||[]).find(t => t.id === tarefaId) || (window._tarefas||[]).find(t => t.id === tarefaId);
  const pidHint = hintTarefa ? hintTarefa.projeto_id || (quadro.projetoId) : null;

  const pedidos = [
    sb.from('tarefas').select('*, projetos(nome)').eq('id', tarefaId).single(),
    sb.from('tarefa_comentarios').select('*').eq('tarefa_id', tarefaId).order('criado_em', { ascending: true }),
    sb.from('tarefas_tempo').select('id,inicio,fim,duracao_segundos,equipe(nome)').eq('tarefa_id', tarefaId).order('inicio', { ascending: false }),
    schema ? sb.from('tarefa_itens').select('*').eq('tarefa_id', tarefaId).order('ordem').order('criado_em') : Promise.resolve({ data: [] }),
    sb.from('equipe').select('id,nome').eq('ativo', true).order('nome'),
    sb.from('tarefas_responsaveis').select('equipe_id').eq('tarefa_id', tarefaId),
  ];
  if(pidHint){
    pedidos.push(sb.from('etapas').select('id,nome,data_fim').eq('projeto_id', pidHint).order('ordem'));
    pedidos.push(sb.from('ambientes').select('id,nome').eq('projeto_id', pidHint).order('ordem'));
  }
  const res = await Promise.all(pedidos);
  const tarefa = res[0].data;
  if(!tarefa) return;
  let etapas = [], ambientes = [];
  if(pidHint && tarefa.projeto_id === pidHint){ etapas = res[6].data||[]; ambientes = res[7].data||[]; }
  else if(tarefa.projeto_id){
    const [e, a] = await Promise.all([
      sb.from('etapas').select('id,nome,data_fim').eq('projeto_id', tarefa.projeto_id).order('ordem'),
      sb.from('ambientes').select('id,nome').eq('projeto_id', tarefa.projeto_id).order('ordem'),
    ]);
    etapas = e.data||[]; ambientes = a.data||[];
  }
  if(!aberto) window._cartaoAlterado = false;
  window._cartao = {
    id: tarefaId, schema, tarefa,
    comentarios: res[1].data||[], registrosTempo: res[2].data||[],
    itens: res[3].data||[], equipe: res[4].data||[],
    resp: new Set((res[5].data||[]).map(r => r.equipe_id)),
    etapas, ambientes,
  };
  abrirModal(cartaoHTML(), { largo:true });
}

function cartaoOpcoes(lista, valor, vazio){
  return `<option value="">${vazio}</option>` + lista.map(x => `<option value="${x.id}" ${x.id===valor?'selected':''}>${esc(x.nome)}</option>`).join('');
}

function cartaoHTML(){
  const c = window._cartao, t = c.tarefa;
  const nomeSalvoComentario = localStorage.getItem('sami_nome_recado') || '';
  const totalSegundos = c.registrosTempo.reduce((soma, r) => soma + (r.duracao_segundos || 0), 0);
  // 2.7 — prazo herdado da etapa, com a data, em cinza.
  const etapaDoCartao = t.etapa_id ? (c.etapas||[]).find(e => e.id === t.etapa_id) : null;
  const prazoEtapa = etapaDoCartao ? etapaDoCartao.data_fim : null;
  const tempoAbertoCartao = (c.registrosTempo||[]).find(r => !r.fim);
  const campo = 'width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;font-family:inherit;font-size:13.5px;';
  const rot = 'font-family:\'IBM Plex Mono\',monospace;font-size:11px;text-transform:uppercase;color:var(--graphite);display:block;margin:0 0 3px;';
  return `
    <div class="cartao-topo">
      <div style="flex:1;min-width:0;">
        <p class="label" style="margin:0 0 4px;">${t.projetos && t.projetos.nome ? esc(t.projetos.nome) : (t.projeto_id ? 'Tarefa do projeto' : 'Tarefa do escritório')}</p>
        <input id="cartaoTitulo" class="cartao-titulo" value="${esc(t.titulo)}" onchange="cartaoSalvarTitulo(this)" onkeydown="if(event.key==='Enter'){this.blur();}" />
      </div>
      <button type="button" class="cartao-x" title="Fechar" onclick="fecharModalEditar()">✕</button>
    </div>

    <div class="cartao-grade">
      <div>
        <label style="${rot}">Andamento</label>
        <select onchange="cartaoSalvarStatus(this.value)" style="${campo}">
          ${QUADRO_STATUS.map(s => `<option value="${s.status}" ${s.status===t.status?'selected':''}>${s.label}</option>`).join('')}
        </select>
      </div>
      <div>
        <label style="${rot}">Prioridade</label>
        <select onchange="cartaoSalvarCampos({prioridade:this.value})" style="${campo}">
          ${PRIORIDADE_TAREFA.map(p => `<option value="${p.valor}" ${prioridadeDe(t)===p.valor?'selected':''}>${p.label}</option>`).join('')}
        </select>
      </div>
      ${t.projeto_id ? `
      <div>
        <label style="${rot}">Etapa</label>
        <select onchange="cartaoSalvarCampos({etapa_id:this.value||null})" style="${campo}">${cartaoOpcoes(c.etapas, t.etapa_id, 'Sem etapa')}</select>
      </div>
      <div>
        <label style="${rot}">Ambiente</label>
        <select onchange="cartaoSalvarCampos({ambiente_id:this.value||null})" style="${campo}">${cartaoOpcoes(c.ambientes, t.ambiente_id, 'Sem ambiente')}</select>
      </div>` : ''}
      <div>
        <label style="${rot}">Início</label>
        <input type="date" value="${t.data_inicio||''}" onchange="cartaoSalvarCampos({data_inicio:this.value||null})" style="${campo}" />
      </div>
      <div>
        <label style="${rot}">Prazo</label>
        <input type="date" value="${t.prazo||''}" onchange="cartaoSalvarCampos({prazo:this.value||null})" style="${campo}" />
      </div>
    </div>
    ${(!t.prazo && prazoEtapa) ? `<p class="muted" style="font-size:11.5px;margin:-4px 0 10px;">Prazo da etapa: ${fmtDataBR(prazoEtapa)} — sem prazo próprio, vale a data de fim da etapa.</p>` : ((!t.prazo && t.etapa_id) ? '<p class="muted" style="font-size:11.5px;margin:-4px 0 10px;">Sem prazo próprio e a etapa também não tem data de fim.</p>' : '')}

    <label style="${rot}">Responsáveis</label>
    <div id="cartaoResp" class="chip-select">${cartaoRespHTML()}</div>

    <label style="display:flex;align-items:center;gap:6px;font-size:13px;color:var(--graphite);margin:0 0 14px;">
      <input type="checkbox" ${t.terceirizado?'checked':''} onchange="cartaoSalvarCampos({terceirizado:this.checked})" /> Terceirizado
    </label>

    ${c.schema ? `
      <label style="${rot}">Observação</label>
      <textarea rows="3" placeholder="Anotações, links, o que combinou..." onchange="cartaoSalvarCampos({observacao:this.value.trim()||null})" style="${campo}resize:vertical;margin-bottom:14px;">${esc(t.observacao||'')}</textarea>

      <div id="cartaoChecklist" class="cartao-secao">${cartaoChecklistHTML()}</div>
    ` : `<p class="muted" style="font-size:12px;margin:0 0 14px;">Observação e lista de itens ficam disponíveis depois de rodar o <b>atualizacao-schema-43.sql</b> no Supabase.</p>`}

    <div class="cartao-secao">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <p class="label" style="margin:0;">Tempo total nessa tarefa</p>
        <p class="mono" style="font-size:15px;font-weight:600;color:var(--terracotta);margin:0;">${fmtHoras(totalSegundos)}</p>
      </div>
      ${c.registrosTempo.length > 0
        ? `<p class="muted" style="font-size:11.5px;margin:6px 0 0;">Somado de ${c.registrosTempo.length} sessão${c.registrosTempo.length>1?'ões':''} de cronômetro${c.registrosTempo.some(r=>!r.fim)?' · uma em andamento agora':''}</p>`
        : '<p class="muted" style="font-size:12.5px;margin:6px 0 0;">Nenhum registro de cronômetro ainda.</p>'}
      ${cronometroPorTarefaAtivo()
        ? (tempoAbertoCartao
          ? `<button type="button" class="timer-stop" style="margin-top:8px;" onclick="pararCronometro('${tempoAbertoCartao.id}');fecharModalEditar();">■ Parar cronômetro</button>`
          : `<div style="display:flex;gap:6px;margin-top:8px;">
              <select id="sel-eq-${c.id}" class="timer-select" style="flex:1;"><option value="">Quem vai trabalhar?</option>${(c.equipe||[]).map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}</select>
              <button type="button" class="timer-go" onclick="iniciarCronometro('${c.id}')">▶ Iniciar</button>
            </div>`)
        : '<p class="muted" style="font-size:11.5px;margin:6px 0 0;">Tempo medido por etapa. Para cronometrar por tarefa, ligue "Mostrar cronômetro em cada tarefa" em Configurações.</p>'}
    </div>

    <div class="cartao-secao">
      <p class="label" style="margin-bottom:10px;">Comentários</p>
      <div style="margin-bottom:10px;max-height:180px;overflow-y:auto;">
        ${c.comentarios.length===0
          ? '<p class="muted" style="font-size:12.5px;">Nenhum comentário ainda.</p>'
          : c.comentarios.map(m => `
            <div style="margin-bottom:10px;">
              <p style="font-size:12px;margin:0;"><b>${esc(m.autor_nome)}</b> <span style="color:var(--graphite);">${new Date(m.criado_em).toLocaleDateString('pt-BR')} ${new Date(m.criado_em).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</span></p>
              <p style="font-size:13px;margin:2px 0 0;">${esc(m.texto)}</p>
            </div>`).join('')}
      </div>
      <form onsubmit="adicionarComentarioTarefa(event,'${c.id}')">
        <input id="comAutor" required value="${esc(nomeSalvoComentario)}" placeholder="Seu nome" style="${campo}padding:7px 9px;margin-bottom:6px;font-size:12.5px;" />
        <div style="display:flex;gap:6px;">
          <input id="comTexto" required placeholder="Escrever um comentário..." style="${campo}flex:1;width:auto;padding:7px 9px;font-size:12.5px;" />
          <button class="btn" style="padding:7px 12px;font-size:11.5px;">Enviar</button>
        </div>
      </form>
    </div>

    <div class="cartao-rodape">
      <button type="button" class="btn-ghost" style="font-size:12px;" onclick="arquivarTarefa('${c.id}')">Arquivar</button>
      <button type="button" class="remove-link" onclick="cartaoExcluir()">Excluir cartão</button>
      <span class="muted" style="font-size:11.5px;margin-left:auto;">Alterações salvas automaticamente.</span>
      <button type="button" class="btn" onclick="fecharModalEditar()">Salvar</button>
    </div>`;
}

function cartaoRespHTML(){
  const c = window._cartao;
  if(c.equipe.length === 0) return '<span class="muted" style="font-size:12.5px;">Nenhuma pessoa cadastrada na equipe.</span>';
  return c.equipe.map(m => `<button type="button" class="chip${c.resp.has(m.id)?' on':''}" onclick="cartaoAlternarResp('${m.id}')">${esc(m.nome)}</button>`).join('');
}

/* Tudo que muda na janela passa por aqui: grava, espelha no quadro e marca as outras telas pra atualizar */
async function cartaoSalvarCampos(campos){
  const c = window._cartao;
  if(!c) return false;
  Object.assign(c.tarefa, campos);
  const r = await sb.from('tarefas').update(campos).eq('id', c.id);
  if(checarErro(r, 'salvar cartão')) return false;
  quadroAplicarLocal(c.id, campos);
  cartaoMarcarAlterado(c);
  return true;
}
/* Marca que o cartão mudou, pra atualizar as outras telas quando a janela fechar.
   Se a janela já fechou (ex.: clicou no X logo depois de editar), atualiza na hora. */
function cartaoMarcarAlterado(c){
  window._cartaoAlterado = true;
  if(window._cartao !== c){ window._cartaoAlterado = false; recarregarAposEdicao(); }
}
function cartaoSalvarTitulo(input){
  const titulo = input.value.trim();
  if(!titulo){ if(window._cartao) input.value = window._cartao.tarefa.titulo; return; }
  cartaoSalvarCampos({ titulo });
}
function cartaoSalvarStatus(status){
  const feito = status === 'concluida';
  cartaoSalvarCampos({ status, concluida_em: feito ? new Date().toISOString() : null });
}
async function cartaoAlternarResp(equipeId){
  const c = window._cartao;
  const tinha = c.resp.has(equipeId);
  if(tinha) c.resp.delete(equipeId); else c.resp.add(equipeId);
  const pintarResp = () => { const el = document.getElementById('cartaoResp'); if(el && window._cartao === c) el.innerHTML = cartaoRespHTML(); };
  pintarResp();
  const r = tinha
    ? await sb.from('tarefas_responsaveis').delete().eq('tarefa_id', c.id).eq('equipe_id', equipeId)
    : await sb.from('tarefas_responsaveis').insert({ tarefa_id: c.id, equipe_id: equipeId });
  if(checarErro(r, 'mudar responsável')){
    if(tinha) c.resp.add(equipeId); else c.resp.delete(equipeId);
    pintarResp();
    return;
  }
  quadro.resp.set(c.id, [...c.resp]);
  quadroAplicarLocal(c.id, {});
  cartaoMarcarAlterado(c);
}
async function cartaoExcluir(){
  const id = window._cartao.id;
  await excluirComConfirmacao('tarefas', id, 'esse cartão (e a lista de itens dele)', () => {
    window._cartaoAlterado = false;
    fecharModalEditar();
    recarregarAposEdicao();
  });
}

/* ---- Lista de itens dentro do cartão ---- */
function cartaoChecklistHTML(){
  const c = window._cartao;
  const feitos = c.itens.filter(i => i.feito).length;
  const pct = c.itens.length ? Math.round(feitos / c.itens.length * 100) : 0;
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
      <p class="label" style="margin:0;">Lista de itens</p>
      <span class="mono" style="font-size:11.5px;color:var(--graphite);">${feitos}/${c.itens.length}</span>
    </div>
    ${c.itens.length ? `<div class="bar" style="margin-bottom:8px;"><div style="width:${pct}%"></div></div>` : ''}
    <div id="cartaoItens" ondragover="cartaoItemDragOver(event)" ondrop="cartaoItemDrop(event)">
      ${c.itens.map(i => `
        <div class="cartao-item${i.feito?' feito':''}" data-id="${i.id}">
          <span class="cartao-alca" draggable="true" title="Arrastar para mudar a ordem" ondragstart="cartaoItemDragStart(event,'${i.id}')" ondragend="cartaoItemDragEnd(event)">⋮⋮</span>
          <input type="checkbox" ${i.feito?'checked':''} onchange="cartaoAlternarItem('${i.id}', this.checked)" />
          <input class="cartao-item-texto" value="${esc(i.texto)}" onchange="cartaoSalvarTextoItem('${i.id}', this)" />
          <button type="button" class="remove-link" title="Remover item" onclick="cartaoRemoverItem('${i.id}')">×</button>
        </div>`).join('')}
    </div>
    <textarea id="cartaoNovoItem" rows="1" class="cartao-novo-item" placeholder="+ Adicionar item (Enter para salvar, cole várias linhas para criar vários)" onkeydown="cartaoTeclaItem(event)"></textarea>
    <button type="button" class="btn-ghost" style="font-size:11.5px;padding:4px 0;" onclick="cartaoAplicarModelo()">+ itens do checklist de conferência</button>`;
}
function cartaoRenderChecklist(){
  const el = document.getElementById('cartaoChecklist');
  if(!el) return;
  const rascunho = (document.getElementById('cartaoNovoItem')||{}).value || '';
  const tinhaFoco = document.activeElement && document.activeElement.id === 'cartaoNovoItem';
  el.innerHTML = cartaoChecklistHTML();
  const ta = document.getElementById('cartaoNovoItem');
  if(ta){ ta.value = rascunho; if(tinhaFoco) ta.focus(); }
}
function cartaoItensParaQuadro(c){
  quadroAplicarLocal(c.id, { itens: c.itens.map(i => ({ id: i.id, feito: i.feito })) });
  cartaoMarcarAlterado(c);
}
function cartaoTeclaItem(e){
  if(e.key === 'Enter' && !e.shiftKey){
    e.preventDefault();
    const ta = e.target, texto = ta.value;
    ta.value = '';
    cartaoAdicionarItens(texto);
  } else if(e.key === 'Escape'){ e.target.value = ''; e.target.blur(); }
}
async function cartaoAdicionarItens(textos){
  const c = window._cartao;
  if(!c) return;
  const lista = (Array.isArray(textos) ? textos : String(textos||'').split(/\n+/)).map(s => String(s).trim()).filter(Boolean);
  if(lista.length === 0) return;
  let ordem = c.itens.reduce((m, i) => Math.max(m, i.ordem || 0), 0);
  const linhas = lista.map(texto => ({ tarefa_id: c.id, texto, ordem: (ordem += 10) }));
  const r = await sb.from('tarefa_itens').insert(linhas).select('*');
  if(checarErro(r, 'adicionar item')) return;
  c.itens.push(...(r.data||[]));
  cartaoRenderChecklist();
  cartaoItensParaQuadro(c);
}
async function cartaoAlternarItem(id, feito){
  const c = window._cartao;
  const item = c.itens.find(i => i.id === id);
  if(!item) return;
  item.feito = feito;
  cartaoRenderChecklist();
  cartaoItensParaQuadro(c);
  const r = await sb.from('tarefa_itens').update({ feito }).eq('id', id);
  if(checarErro(r, 'marcar item')){ item.feito = !feito; cartaoRenderChecklist(); cartaoItensParaQuadro(c); }
}
async function cartaoSalvarTextoItem(id, input){
  const c = window._cartao;
  const item = c.itens.find(i => i.id === id);
  const texto = input.value.trim();
  if(!item) return;
  if(!texto){ input.value = item.texto; return; }
  item.texto = texto;
  const r = await sb.from('tarefa_itens').update({ texto }).eq('id', id);
  checarErro(r, 'editar item');
}
async function cartaoRemoverItem(id){
  const c = window._cartao;
  const anterior = c.itens.slice();
  c.itens = c.itens.filter(i => i.id !== id);
  cartaoRenderChecklist();
  cartaoItensParaQuadro(c);
  const r = await sb.from('tarefa_itens').delete().eq('id', id);
  if(checarErro(r, 'remover item')){ c.itens = anterior; cartaoRenderChecklist(); cartaoItensParaQuadro(c); }
}
async function cartaoAplicarModelo(){
  const c = window._cartao;
  if(!c) return;
  const { data: modelo } = await sb.from('checklist_modelo_itens').select('titulo').order('ordem');
  if(!modelo || modelo.length === 0){
    alert('Ainda não tem nenhum item no checklist de conferência.\nCadastre em Configurações → Checklist de conferência.');
    return;
  }
  const jaTem = new Set(c.itens.map(i => i.texto));
  const novos = modelo.map(m => m.titulo).filter(tt => !jaTem.has(tt));
  if(novos.length === 0){ alert('Esse cartão já tem todos os itens do checklist de conferência.'); return; }
  await cartaoAdicionarItens(novos);
}

/* Reordenar os itens arrastando pela alça ⋮⋮ */
let _cartaoItemArrastado = null;
function cartaoItemDragStart(e, id){
  _cartaoItemArrastado = id;
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', id); } catch(_) {}
  const linha = e.currentTarget.closest('.cartao-item');
  if(linha){ try { e.dataTransfer.setDragImage(linha, 10, 10); } catch(_) {} linha.classList.add('dragging'); }
}
function cartaoItemDragEnd(){
  _cartaoItemArrastado = null;
  document.querySelectorAll('.cartao-item.dragging, .cartao-item.drop-marca').forEach(el => el.classList.remove('dragging','drop-marca'));
}
function cartaoItemSobOPonteiro(y){
  for(const el of document.querySelectorAll('#cartaoItens .cartao-item:not(.dragging)')){
    const caixa = el.getBoundingClientRect();
    if(y < caixa.top + caixa.height/2) return el;
  }
  return null;
}
function cartaoItemDragOver(e){
  if(!_cartaoItemArrastado) return;
  e.preventDefault();
  document.querySelectorAll('.cartao-item.drop-marca').forEach(el => el.classList.remove('drop-marca'));
  const alvo = cartaoItemSobOPonteiro(e.clientY);
  if(alvo) alvo.classList.add('drop-marca');
}
async function cartaoItemDrop(e){
  e.preventDefault();
  const id = _cartaoItemArrastado;
  _cartaoItemArrastado = null;
  if(!id) return;
  const c = window._cartao;
  const alvo = cartaoItemSobOPonteiro(e.clientY);
  const ids = c.itens.map(i => i.id).filter(x => x !== id);
  const pos = alvo ? ids.indexOf(alvo.dataset.id) : ids.length;
  ids.splice(pos < 0 ? ids.length : pos, 0, id);
  const porId = new Map(c.itens.map(i => [i.id, i]));
  const escritas = [];
  ids.forEach((iid, idx) => {
    const item = porId.get(iid);
    if(item && item.ordem !== (idx+1) * 10){ item.ordem = (idx+1) * 10; escritas.push(sb.from('tarefa_itens').update({ ordem: item.ordem }).eq('id', iid)); }
  });
  c.itens = ids.map(iid => porId.get(iid));
  cartaoRenderChecklist();
  const resultados = await Promise.all(escritas);
  const falhou = resultados.find(r => r && r.error);
  if(falhou) checarErro(falhou, 'reordenar itens');
}


/* ---- Financeiro do projeto ---- */
function somaMeses(dataStr, n){
  const d = new Date(dataStr + 'T00:00:00');
  d.setMonth(d.getMonth() + n);
  return d.toISOString().slice(0, 10);
}

async function gerarParcelasContrato(e){
  e.preventDefault();
  const total = parseValorBR(document.getElementById('gpTotal').value);
  const entrada = document.getElementById('gpEntrada').value.trim() ? parseValorBR(document.getElementById('gpEntrada').value) : 0;
  const dataEntrada = document.getElementById('gpDataEntrada').value;
  const qtd = parseInt(document.getElementById('gpQtd').value, 10);
  const primeiraData = document.getElementById('gpPrimeiraData').value;

  if(isNaN(total) || total <= 0){ alert('Digite o valor total do contrato.'); return; }
  if(entrada > 0 && !dataEntrada){ alert('Coloca a data da entrada.'); return; }
  if(!qtd || qtd < 1 || !primeiraData){ alert('Preenche o número de parcelas e a data da 1ª.'); return; }
  if(entrada > total){ alert('A entrada não pode ser maior que o valor total.'); return; }

  const restante = total - entrada;
  const valorParcela = Math.floor((restante / qtd) * 100) / 100;
  const diferencaArredondamento = Math.round((restante - valorParcela * qtd) * 100) / 100;

  const novasParcelas = [];
  if(entrada > 0){
    novasParcelas.push({ projeto_id: projetoAtualId, descricao: 'Entrada', valor: entrada, vencimento: dataEntrada });
  }
  for(let i = 0; i < qtd; i++){
    const valor = i === qtd - 1 ? valorParcela + diferencaArredondamento : valorParcela;
    novasParcelas.push({
      projeto_id: projetoAtualId,
      descricao: `Parcela ${i+1}/${qtd}`,
      valor,
      vencimento: somaMeses(primeiraData, i),
    });
  }

  // 1.3/1.4 — confirma antes de gerar e avisa se já existirem parcelas,
  // para não duplicar sem perceber (foi o que gerou os valores divergentes).
  const { data: parcelasExistentes } = await sb.from('financeiro_parcelas').select('id,valor').eq('projeto_id', projetoAtualId);
  const qtdExistentes = (parcelasExistentes||[]).length;
  const totalExistente = (parcelasExistentes||[]).reduce((s,p) => s + Number(p.valor||0), 0);
  const resumoNovas = `${qtd}x de ${fmtMoeda(valorParcela)}${entrada > 0 ? ` + entrada de ${fmtMoeda(entrada)}` : ''} (total ${fmtMoeda(total)})`;
  if(!confirm(`Gerar as parcelas do contrato?\n${resumoNovas}${qtdExistentes > 0 ? `\n\nAtenção: já existem ${qtdExistentes} parcela(s) neste projeto (total ${fmtMoeda(totalExistente)}). Gerar de novo vai duplicar as parcelas.` : ''}`)) return;

  const resultado = await sb.from('financeiro_parcelas').insert(novasParcelas);
  if(checarErro(resultado, 'gerar parcelas do contrato')) return;

  e.target.reset();
  toggleForm('formGerarParcelas', false);
  loadProjetoDetalhe(projetoAtualId);
}

function atualizarPreviewParcelas(){
  const preview = document.getElementById('gpPreview');
  if(!preview) return;
  const total = parseValorBR(document.getElementById('gpTotal').value);
  const entrada = document.getElementById('gpEntrada').value.trim() ? parseValorBR(document.getElementById('gpEntrada').value) : 0;
  const qtd = parseInt(document.getElementById('gpQtd').value, 10);
  if(isNaN(total) || total<=0 || !qtd || qtd<1){ preview.textContent = ''; return; }
  const restante = total - entrada;
  const valorParcela = restante / qtd;
  preview.textContent = `${qtd}x de ${fmtMoeda(valorParcela)} (total das parcelas: ${fmtMoeda(restante)}${entrada>0?` + entrada de ${fmtMoeda(entrada)}`:''})`;
}

async function adicionarParcelaProjeto(e){
  e.preventDefault();
  const valor = document.getElementById('fpValor').value;
  const vencimento = document.getElementById('fpVencimento').value;
  if(!valor || !vencimento) return;
  const resultado = await sb.from('financeiro_parcelas').insert({
    projeto_id: projetoAtualId,
    descricao: document.getElementById('fpDescricao').value.trim() || null,
    valor: parseValorBR(valor),
    vencimento,
  });
  if(checarErro(resultado, 'lançar parcela')) return;
  e.target.reset();
  loadProjetoDetalhe(projetoAtualId);
}
async function marcarParcelaProjetoPaga(id){
  const resultado = await sb.from('financeiro_parcelas').update({ status: 'pago', data_pagamento: dataLocalISO() }).eq('id', id);
  if(checarErro(resultado, 'marcar parcela como paga')) return;
  loadProjetoDetalhe(projetoAtualId);
}
async function excluirParcelaProjeto(id){
  await excluirComConfirmacao('financeiro_parcelas', id, 'essa parcela', () => loadProjetoDetalhe(projetoAtualId));
}

/* ---- Visitas ---- */
async function adicionarVisita(e){
  e.preventDefault();
  const data = document.getElementById('vsData').value;
  if(!data) return;
  const linkFotos = document.getElementById('vsLinkFotos')?.value.trim() || null;
  const pendencias = (document.getElementById('vsPendencias')?.value || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
  const pendResp = document.getElementById('vsPendResp')?.value || null;
  const pendPrazo = document.getElementById('vsPendPrazo')?.value || null;
  const resultado = await sb.from('registros_visita').insert({
    projeto_id: projetoAtualId,
    data,
    local: document.getElementById('vsLocal').value.trim() || null,
    participantes: document.getElementById('vsParticipantes').value.trim() || null,
    assuntos: document.getElementById('vsAssuntos').value.trim() || null,
  }).select('id').single();
  if(checarErro(resultado, 'registrar visita')) return;
  // 4.8 — link das fotos, salvo separado para não travar se a coluna não existir.
  if(resultado.data && linkFotos){
    await sb.from('registros_visita').update({ link_fotos: linkFotos }).eq('id', resultado.data.id);
  }
  // 4.8 — cada pendência vira uma tarefa do projeto, em A fazer.
  if(pendencias.length > 0){
    const etapaAtual = (window._etapasProjeto||[]).find(et => et.status === 'em_andamento');
    const s43 = await temSchema43();
    for(const titulo of pendencias){
      const nova = { projeto_id: projetoAtualId, titulo, status: 'pendente', etapa_id: etapaAtual?.id || null, prazo: pendPrazo };
      if(s43) nova.observacao = `Pendência da visita de ${fmtDataBR(data)}`;
      const rTarefa = await sb.from('tarefas').insert(nova).select('id').single();
      if(rTarefa.data && pendResp){
        await sb.from('tarefas_responsaveis').insert({ tarefa_id: rTarefa.data.id, equipe_id: pendResp });
      }
    }
  }
  e.target.reset();
  loadProjetoDetalhe(projetoAtualId);
}
async function alternarVisitaFlag(id, campo, valorAtual){
  const r = await sb.from('registros_visita').update({ [campo]: !valorAtual }).eq('id', id);
  if(checarErro(r, 'atualizar visita')) return;
  loadProjetoDetalhe(projetoAtualId);
}
async function excluirVisita(id){
  await excluirComConfirmacao('registros_visita', id, 'esse registro de visita', () => loadProjetoDetalhe(projetoAtualId));
}

/* ---- Relatórios de obra ---- */
async function criarRelatorioObra(e){
  e.preventDefault();
  const dataVisita = document.getElementById('roDataVisita').value;
  if(!dataVisita) return;
  const resultado = await sb.from('relatorios_obra').insert({
    projeto_id: projetoAtualId,
    registro_visita_id: document.getElementById('roVisita').value || null,
    data_visita: dataVisita,
    objetivo_visita: document.getElementById('roObjetivo').value.trim() || null,
    responsavel_visita: document.getElementById('roResponsavel').value.trim() || null,
    itens_verificados: document.getElementById('roItens').value.trim() || null,
    acoes_a_tomar: document.getElementById('roAcoes').value.trim() || null,
    comunicacao: document.getElementById('roComunicacao').value.trim() || null,
    link_fotos: document.getElementById('roFotos').value.trim() || null,
  });
  if(checarErro(resultado, 'criar relatório de obra')) return;
  e.target.reset();
  toggleForm('formRelatorioObra', false);
  loadProjetoDetalhe(projetoAtualId);
}
async function excluirRelatorio(id){
  await excluirComConfirmacao('relatorios_obra', id, 'esse relatório de obra', () => loadProjetoDetalhe(projetoAtualId));
}
function abrirRelatorio(id){
  const r = (window._relatoriosProjeto||[]).find(x => x.id===id);
  if(!r || !dadosProjetoAtual) return;
  const p = dadosProjetoAtual;
  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`Relatório de Acompanhamento de Obra — ${esc(p.nome)}`, `    <h1>Relatório de Acompanhamento de Obra</h1>
    <p style="color:#5C554C;">${esc(p.nome)}</p>

    <h2>Informações Gerais do Projeto</h2>
    <table>
      <tr><td>Nome do projeto</td><td>${esc(p.nome)}</td></tr>
      <tr><td>Localização</td><td>${esc(p.localizacao || '—')}</td></tr>
      <tr><td>Data de início da obra</td><td>${p.data_inicio_obra ? fmtDataBR(p.data_inicio_obra) : '—'}</td></tr>
      <tr><td>Arquiteta responsável</td><td>${esc(p.arquiteta_responsavel || '—')}</td></tr>
      <tr><td>Empresa de engenharia</td><td>${esc(p.empresa_engenharia || '—')}</td></tr>
    </table>

    <h2>Observações Gerais</h2>
    <table>
      <tr><td>Data da visita</td><td>${fmtDataBR(r.data_visita)}</td></tr>
      <tr><td>Objetivo da visita</td><td>${esc(r.objetivo_visita || '—')}</td></tr>
      <tr><td>Responsável pela visita</td><td>${esc(r.responsavel_visita || '—')}</td></tr>
    </table>

    <h2>Itens Verificados (Feedback do Arquiteto)</h2>
    <p>${esc(r.itens_verificados || '—').replace(/\n/g,'<br>')}</p>

    <h2>Ações a Serem Tomadas</h2>
    <p>${esc(r.acoes_a_tomar || '—').replace(/\n/g,'<br>')}</p>

    <h2>Comunicação e Coordenação</h2>
    <p>${esc(r.comunicacao || '—').replace(/\n/g,'<br>')}</p>

    <h2>Registro Fotográfico</h2>
    <p>${r.link_fotos ? `<a href="${esc(r.link_fotos)}">${esc(r.link_fotos)}</a>` : '—'}</p>
    
    `, `p{font-size:14px;}table{width:100%;font-size:13.5px;margin-top:8px;}td{padding:3px 0;vertical-align:top;}td:first-child{color:#5C554C;width:220px;}`));
  janela.document.close();
}

/* ---- Dados da obra ---- */
async function salvarDadosObra(e){
  e.preventDefault();
  // 1.5 — o início da obra não pode ser depois da previsão de entrega do projeto.
  const dataInicioObra = document.getElementById('doDataInicio').value || null;
  if(dataInicioObra && dadosProjetoAtual?.data_prevista && dataInicioObra > dadosProjetoAtual.data_prevista){
    alert('O início da obra não pode ser depois da previsão de entrega do projeto.'); return;
  }
  const arquivoFoto = document.getElementById('doFoto').files[0];
  const valorContratoObra = document.getElementById('doValorContrato')?.value.trim() ? parseValorBR(document.getElementById('doValorContrato').value) : null;
  const atualizacao = {
    cliente_id: document.getElementById('doClienteId').value || null,
    localizacao: document.getElementById('doLocalizacao').value.trim() || null,
    data_inicio_obra: document.getElementById('doDataInicio').value || null,
    arquiteta_responsavel: document.getElementById('doArquiteta').value.trim() || null,
    empresa_engenharia: document.getElementById('doEmpresa').value.trim() || null,
    is_modelo: document.getElementById('doModelo').checked,
  };
  if(arquivoFoto){
    const capaUrl = await uploadFotoProjeto(arquivoFoto);
    if(capaUrl) atualizacao.capa_url = capaUrl;
  }
  const r = await sb.from('projetos').update(atualizacao).eq('id', projetoAtualId);
  if(checarErro(r, 'salvar dados da obra')) return;
  // 4.2 — valor do contrato, salvo separado para não travar se o SQL ainda não foi rodado.
  if(valorContratoObra && !isNaN(valorContratoObra)){
    await sb.from('projetos').update({ valor_contrato: valorContratoObra }).eq('id', projetoAtualId);
  }
  loadProjetoDetalhe(projetoAtualId);
}


/* ================= TAREFAS (kanban global) ================= */
const STATUS_TAREFA = [
  { status:'pendente', label:'A fazer' },
  { status:'em_andamento', label:'Fazendo' },
  { status:'concluida', label:'Feito' },
];
const STATUS_TAREFA_LABEL = { pendente:'A fazer', em_andamento:'Fazendo', concluida:'Feito' };

let filtroTarefaAtual = 'todas';
let filtroAmbienteAtual = 'todos';
let filtroProjetoAtual = 'todos';
let filtroPrioridadeAtual = 'todas';
let visaoTarefaAtual = 'kanban';

async function loadTarefas(){
  // "true" preserva a opção "Tarefa do escritório (sem projeto)" no seletor —
  // sem isso, toda tarefa criada aqui sem querer ia parar dentro do primeiro
  // projeto da lista (em ordem alfabética) e sumia do painel de tarefas do escritório.
  const selNtProjeto = document.getElementById('ntProjeto');
  selNtProjeto.dataset.opcional = 'true';
  const projetoSelecionadoAntes = selNtProjeto.value;
  const responsaveisMarcadosAntes = new Set([...document.querySelectorAll('#ntResponsaveis .chip.on')].map(c => c.dataset.id));

  // Tudo numa ida só ao servidor (antes eram 4 em fila, e cada arrastada no Kanban
  // esperava isso tudo antes de a tela mudar — dava a sensação de travado).
  const carregandoProjetos = preencherSelectProjetos('ntProjeto');
  const s43 = await temSchema43();
  const [{ data: equipe }, { data: tarefas }, { data: responsaveis }, { data: temposAbertos }, { data: todasEtapas }, { data: temposFechados }] = await Promise.all([
    sb.from('equipe').select('id,nome').eq('ativo', true).order('nome'),
    sb.from('tarefas').select('id,titulo,status,terceirizado,prazo,data_inicio,projeto_id,etapa_id,ambiente_id,ordem_manual,concluida_em,criado_em,prioridade,' + (s43 ? 'cartao,' : '') + 'projetos(nome),ambientes(nome)').eq('arquivada', false).order('ordem_manual',{ascending:true,nullsFirst:false}).order('criado_em',{ascending:true}),
    sb.from('tarefas_responsaveis').select('tarefa_id,equipe_id,equipe(nome)'),
    sb.from('tarefas_tempo').select('id,tarefa_id,etapa_id,equipe_id,inicio,equipe(nome)').is('fim', null),
    sb.from('etapas').select('id,nome,data_fim'),
    sb.from('tarefas_tempo').select('tarefa_id,duracao_segundos').not('duracao_segundos','is',null),
  ]);
  await carregandoProjetos;
  // O recarregamento refaz o seletor e os chips; devolve o que a pessoa já tinha escolhido no formulário
  if(projetoSelecionadoAntes && [...selNtProjeto.options].some(o => o.value === projetoSelecionadoAntes)) selNtProjeto.value = projetoSelecionadoAntes;
  window._equipeAtiva = equipe || [];
  document.getElementById('ntResponsaveis').innerHTML = (equipe||[]).map(m =>
    `<button type="button" class="chip${responsaveisMarcadosAntes.has(String(m.id)) ? ' on' : ''}" data-id="${m.id}" onclick="this.classList.toggle('on')">${esc(m.nome)}</button>`
  ).join('');
  window._etapaNomeGlobalMap = new Map((todasEtapas||[]).map(e => [e.id, e.nome]));
  window._etapaPrazoMap = new Map((todasEtapas||[]).map(e => [e.id, e.data_fim]));

  /* 1.1 — Tarefa sem prazo próprio herda o prazo da etapa dela.
     Assim você define a data uma vez na etapa e vale pra todas as tarefas dentro. */
  aplicarPrazoEfetivo(tarefas, window._etapaPrazoMap);

  // Tempo total já cronometrado em cada tarefa (soma de todas as sessões)
  const totalPorTarefa = new Map();
  (temposFechados||[]).forEach(t => {
    totalPorTarefa.set(t.tarefa_id, (totalPorTarefa.get(t.tarefa_id)||0) + (t.duracao_segundos||0));
  });
  window._tempoTotalPorTarefa = totalPorTarefa;

  const respPorTarefa = new Map();
  (responsaveis||[]).forEach(r => {
    if(!r.equipe?.nome) return;
    const atual = respPorTarefa.get(r.tarefa_id) || [];
    atual.push(r.equipe.nome);
    respPorTarefa.set(r.tarefa_id, atual);
  });

  window._tarefas = tarefas || [];
  window._respPorTarefa = respPorTarefa;
  window._tempoAbertoPorTarefa = new Map((temposAbertos||[]).filter(t => t.tarefa_id).map(t => [t.tarefa_id, t]));

  // Cronômetros de etapa rodando agora (podem ter mais de uma pessoa na mesma etapa)
  const tempoAbertoPorEtapa = new Map();
  (temposAbertos||[]).filter(t => t.etapa_id).forEach(t => {
    const atual = tempoAbertoPorEtapa.get(t.etapa_id) || [];
    atual.push(t);
    tempoAbertoPorEtapa.set(t.etapa_id, atual);
  });
  window._tempoAbertoPorEtapa = tempoAbertoPorEtapa;

  // Total de tarefas e quantas já estão concluídas em cada etapa (pra agrupar no kanban) —
  // sempre olhando todas as tarefas da etapa, não só as que passam pelos filtros da tela
  const etapaTotaisMap = new Map();
  (tarefas||[]).forEach(t => {
    if(!t.etapa_id) return;
    const atual = etapaTotaisMap.get(t.etapa_id) || { total:0, concluidas:0 };
    atual.total++;
    if(t.status === 'concluida') atual.concluidas++;
    etapaTotaisMap.set(t.etapa_id, atual);
  });
  window._etapaTotaisMap = etapaTotaisMap;

  // 2.11 — filtro por projeto na visão global, para ver um projeto por vez
  // quando há vários projetos em andamento com tarefas de mesmo nome.
  const projetosUnicos = new Map();
  (tarefas||[]).forEach(t => { if(t.projeto_id && t.projetos?.nome) projetosUnicos.set(t.projeto_id, t.projetos.nome); });
  const selProjeto = document.getElementById('filtroProjetoTarefas');
  if(selProjeto){
    const valorAtualProj = selProjeto.value || 'todos';
    selProjeto.innerHTML = '<option value="todos">Todos os projetos</option><option value="sem_projeto">Sem projeto (Escritório)</option>' +
      Array.from(projetosUnicos.entries()).map(([id,nome]) => `<option value="${id}">${esc(nome)}</option>`).join('');
    selProjeto.value = valorAtualProj;
    if(selProjeto.value !== valorAtualProj){ filtroProjetoAtual = 'todos'; selProjeto.value = 'todos'; }
  }

  const ambientesUnicos = new Map();
  (tarefas||[]).forEach(t => { if(t.ambiente_id && t.ambientes?.nome) ambientesUnicos.set(t.ambiente_id, t.ambientes.nome); });
  const selAmbiente = document.getElementById('filtroAmbienteTarefas');
  const valorAtualSel = selAmbiente.value || 'todos';
  selAmbiente.innerHTML = '<option value="todos">Todos os ambientes</option><option value="sem_ambiente">Sem ambiente</option>' +
    Array.from(ambientesUnicos.entries()).map(([id,nome]) => `<option value="${id}">${esc(nome)}</option>`).join('');
  selAmbiente.value = valorAtualSel;
  if(selAmbiente.value !== valorAtualSel){ filtroAmbienteAtual = 'todos'; selAmbiente.value = 'todos'; }

  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const limiteAlerta = new Date(hoje); limiteAlerta.setDate(limiteAlerta.getDate() + DIAS_ALERTA_PRAZO);
  const atrasadas = window._tarefas.filter(t => t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') < hoje);
  const vencendoEmBreve = window._tarefas.filter(t => t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') >= hoje && new Date(t.prazo+'T00:00:00') <= limiteAlerta);
  const alertaEl = document.getElementById('alertaAtrasadas');

  let htmlAlerta = '';
  if(atrasadas.length>0){
    htmlAlerta += `<p class="label mono">${atrasadas.length===1?'1 tarefa fora do prazo':atrasadas.length+' tarefas fora do prazo'}</p>
      <ul style="margin:6px 0 14px;padding-left:18px;">
        ${atrasadas.map(t => `<li>${esc(t.titulo)} — ${esc(t.projetos?.nome||'')} · venceu em ${fmtDataBR(t.prazo)}</li>`).join('')}
      </ul>`;
  }
  if(vencendoEmBreve.length>0){
    htmlAlerta += `<p class="label mono" style="color:var(--clay);">${vencendoEmBreve.length===1?'1 tarefa vencendo':vencendoEmBreve.length+' tarefas vencendo'} nos próximos ${DIAS_ALERTA_PRAZO} dias</p>
      <ul style="margin:6px 0 0;padding-left:18px;">
        ${vencendoEmBreve.map(t => `<li>${esc(t.titulo)} — ${esc(t.projetos?.nome||'')} · vence em ${fmtDataBR(t.prazo)}</li>`).join('')}
      </ul>`;
  }
  if(htmlAlerta){
    alertaEl.classList.remove('hidden');
    alertaEl.innerHTML = htmlAlerta;
  } else {
    alertaEl.classList.add('hidden');
  }

  // Se a pessoa começou a arrastar outro card enquanto isso carregava, redesenhar a tela
  // agora cancelaria o arrasto dela — espera ela soltar.
  if(arrastoEmAndamento()) _renderAdiado = true;
  else renderTarefas();
}

function filtrarTarefas(filtro){
  filtroTarefaAtual = filtro;
  document.querySelectorAll('#filtroStatusTarefas .chip').forEach(c => c.classList.toggle('on', c.dataset.filtro===filtro));
  renderTarefas();
}
function filtrarAmbienteTarefas(valor){
  filtroAmbienteAtual = valor;
  renderTarefas();
}
function filtrarProjetoTarefas(valor){
  filtroProjetoAtual = valor;
  renderTarefas();
}
function filtrarPrioridadeTarefas(valor){
  filtroPrioridadeAtual = valor;
  renderTarefas();
}
function alternarVisaoTarefas(visao){
  visaoTarefaAtual = visao;
  document.querySelectorAll('[data-view-tarefa]').forEach(c => c.classList.toggle('on', c.dataset.viewTarefa===visao));
  document.getElementById('kanbanTarefas').style.display = visao==='kanban' ? 'grid' : 'none';
  document.getElementById('listaFlatTarefas').style.display = visao==='kanban' ? 'none' : 'block';
  renderTarefas();
}

function tarefasFiltradas(){
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const limiteConcluidas = new Date(hoje);
  limiteConcluidas.setDate(limiteConcluidas.getDate() - DIAS_MOSTRAR_CONCLUIDAS);

  return (window._tarefas||[]).filter(t => {
    const atrasada = t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') < hoje;

    // Concluída há mais de X dias some da tela (continua no banco e nos relatórios).
    // Se você filtrar explicitamente por "Concluída", mostra todas.
    if(t.status==='concluida' && filtroTarefaAtual!=='concluida'){
      const quando = t.concluida_em ? new Date(t.concluida_em) : (t.criado_em ? new Date(t.criado_em) : null);
      if(quando && quando < limiteConcluidas) return false;
    }

    if(filtroProjetoAtual!=='todos'){
      if(filtroProjetoAtual==='sem_projeto' && t.projeto_id) return false;
      if(filtroProjetoAtual!=='sem_projeto' && t.projeto_id!==filtroProjetoAtual) return false;
    }
    if(filtroPrioridadeAtual!=='todas' && prioridadeDe(t)!==filtroPrioridadeAtual) return false;
    if(filtroAmbienteAtual!=='todos'){
      if(filtroAmbienteAtual==='sem_ambiente' && t.ambiente_id) return false;
      if(filtroAmbienteAtual!=='sem_ambiente' && t.ambiente_id!==filtroAmbienteAtual) return false;
    }
    if(filtroTarefaAtual==='todas') return true;
    if(filtroTarefaAtual==='atrasada') return atrasada;
    if(filtroTarefaAtual==='escritorio') return !t.projeto_id;
    return t.status===filtroTarefaAtual;
  });
}

function renderTarefas(){
  if(visaoTarefaAtual==='kanban') renderKanbanTarefas();
  else renderListaFlatTarefas();
}

const DOT_CLASS = { pendente:'pendente', em_andamento:'andamento', concluida:'concluida' };

function renderKanbanTarefas(){
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const tarefasVisiveis = tarefasFiltradas();
  const respPorTarefa = window._respPorTarefa || new Map();
  const tempoAbertoPorTarefa = window._tempoAbertoPorTarefa || new Map();
  const tempoAbertoPorEtapa = window._tempoAbertoPorEtapa || new Map();
  const etapaTotaisMap = window._etapaTotaisMap || new Map();
  const equipeAtiva = window._equipeAtiva || [];

  document.getElementById('kanbanTarefas').innerHTML = STATUS_TAREFA.map(col => {
    const itens = tarefasVisiveis.filter(t => t.status===col.status);

    // Tarefas com etapa se juntam num card compacto por etapa; sem etapa (Escritório
    // ou soltas no projeto) continuam cada uma como card individual, do jeito que já era.
    const gruposEtapa = new Map();
    const individuais = [];
    itens.forEach(t => {
      if(t.etapa_id && !t.cartao){   // cartões do quadro novo aparecem um a um; só o checklist antigo se junta por etapa
        if(!gruposEtapa.has(t.etapa_id)){
          gruposEtapa.set(t.etapa_id, {
            etapaId: t.etapa_id,
            etapaNome: window._etapaNomeGlobalMap?.get(t.etapa_id) || 'Etapa',
            projetoId: t.projeto_id,
            projetoNome: t.projetos?.nome || '',
            nessaColuna: 0,
          });
        }
        gruposEtapa.get(t.etapa_id).nessaColuna++;
      } else {
        individuais.push(t);
      }
    });

    const cardsEtapa = Array.from(gruposEtapa.values()).map(g => {
      const totais = etapaTotaisMap.get(g.etapaId) || { total:g.nessaColuna, concluidas:0 };
      const pct = totais.total ? Math.round(totais.concluidas/totais.total*100) : 0;
      const rodando = tempoAbertoPorEtapa.get(g.etapaId) || [];

      // Pra não precisar abrir o projeto: um play direto no card pra cronometrar a etapa.
      // Rodando, mostra quem tá nela e um jeito de parar; parado, um play que revela
      // rapidinho o "quem vai trabalhar" antes de começar a contar.
      const indicador = rodando.length > 0
        ? `<span class="timer-dot" style="background:var(--alert);animation:timerPulse 1.4s ease-in-out infinite;" title="Cronômetro rodando"></span>`
        : `<button type="button" class="timer-go-icon" title="Iniciar cronômetro dessa etapa" onclick="this.closest('.task-card').querySelector('.cron-kanban-picker').classList.toggle('hidden')">▶</button>`;

      const linhaExtra = rodando.length > 0
        ? `<div class="cron-kanban-rodando" onclick="event.stopPropagation()">
            ${rodando.map(r => `
              <div class="cron-rodando-mini">
                <span class="cron-rodando-txt"><b>${esc(r.equipe?.nome||'')}</b> desde ${new Date(r.inicio).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</span>
                <button type="button" class="timer-stop" onclick="pararCronometroEtapa('${r.id}')">■ Parar</button>
              </div>`).join('')}
          </div>`
        : `<div class="cron-kanban-picker hidden" onclick="event.stopPropagation()">
            <select class="timer-select">
              <option value="">Quem vai trabalhar?</option>
              ${equipeAtiva.map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}
            </select>
            <button type="button" class="timer-go" onclick="iniciarCronometroEtapaKanban('${g.etapaId}', this)">▶ Iniciar</button>
          </div>`;

      return `<div class="task-card etapa-compacta" onclick="abrirModalEtapaTarefas('${g.etapaId}')">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div style="flex:1;min-width:0;">
            <p class="label" style="margin-bottom:2px;">${esc(g.projetoNome)}</p>
            <p class="task-title" style="margin-bottom:0;">${esc(g.etapaNome)}</p>
          </div>
          <div onclick="event.stopPropagation()">${indicador}</div>
        </div>
        ${linhaExtra}
        <div class="bar" style="margin:8px 0 4px;"><div style="width:${pct}%"></div></div>
        <p class="barcaption" style="margin:0;">☑ ${totais.concluidas} de ${totais.total} itens concluídos · ${g.nessaColuna} neste cartão</p>
      </div>`;
    }).join('');

    return `<div class="kanban-col" ondragover="dragOverColuna(event,this)" ondragleave="this.classList.remove('drag-over')" ondrop="dropColuna(event,'${col.status}',this)">
      <div class="col-header">
        <span class="col-dot ${DOT_CLASS[col.status]}"></span>
        <p class="col-label">${col.label}</p>
        <span class="col-count">${itens.length}</span>
      </div>
      ${itens.length===0 ? '<p class="muted" style="font-size:13px;padding:4px;">Nenhuma tarefa aqui.</p>' : ''}
      ${cardsEtapa}
      ${individuais.map(t => {
        const atrasada = t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') < hoje;
        const resp = respPorTarefa.get(t.id) || [];
        const tempoAberto = tempoAbertoPorTarefa.get(t.id);
        return `<div class="task-card${atrasada?' atrasada':''}" draggable="true" data-tarefa-id="${t.id}" onclick="cliqueCardTarefa(event,'${t.id}')" ondragstart="dragStartTarefa(event,'${t.id}')" ondragend="dragEndTarefa(event)">
          <p class="label" style="margin-bottom:2px;">${t.projeto_id
            ? `<a href="#" onclick="event.preventDefault();navigate('projeto-detalhe',{projetoId:'${t.projeto_id}'})" style="color:inherit;text-decoration:none;border-bottom:1px dotted var(--terracotta);">${esc(t.projetos?.nome||'')}</a>`
            : '<span style="color:var(--clay);">Escritório</span>'}${t.ambientes?.nome ? ` · ${esc(t.ambientes.nome)}` : ''}</p>
          <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;">
            <p class="task-title">${esc(t.titulo)}</p>
            <div style="display:flex;gap:8px;flex-shrink:0;">
              <button class="edit-link" onclick="abrirModalEditarTarefa('${t.id}')">editar</button>
              <button class="remove-link" onclick="excluirTarefaKanban('${t.id}')">remover</button>
            </div>
          </div>
          <div style="margin-bottom:6px;">
            ${atrasada ? '<span class="badge alert">Atrasada</span>' : ''}
            ${t.terceirizado ? '<span class="badge clay">Terceirizado</span>' : ''}
            ${prioridadeDe(t)!=='normal' ? `<span class="badge ${prioridadeDe(t)==='urgente'?'alert':prioridadeDe(t)==='alta'?'clay':'line'}">${PRIORIDADE_LABEL[prioridadeDe(t)]}</span>` : ''}
            ${resp.map(n => `<span class="badge line">${esc(n)}</span>`).join('')}
          </div>
          ${(t.data_inicio || t.prazo) ? `<p style="font-size:12px;margin:0 0 8px;color:${atrasada?'var(--alert)':'var(--graphite)'};">${t.data_inicio?`Início: ${fmtDataBR(t.data_inicio)}`:''}${t.data_inicio&&t.prazo?' · ':''}${t.prazo?`Prazo: ${fmtDataBR(t.prazo)}${t.prazo_herdado?' <span style="opacity:.7;font-size:11px;">(da etapa)</span>':''}`:''}</p>` : ''}
          ${(!cronometroPorTarefaAtivo() && !tempoAberto) ? '' : tempoAberto
            ? `<div class="timer-box running">
                <p class="timer-box-label"><span class="timer-dot"></span>Cronômetro rodando</p>
                <div class="timer-running-info">
                  <span class="timer-running-text"><b>${esc(tempoAberto.equipe?.nome||'')}</b> · desde ${new Date(tempoAberto.inicio).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</span>
                  <button class="timer-stop" onclick="pararCronometro('${tempoAberto.id}')">■ Parar</button>
                </div>
              </div>`
            : `<div class="timer-box">
                <p class="timer-box-label"><span class="timer-dot"></span>Cronômetro</p>
                <div class="timer-row">
                  <select id="sel-eq-${t.id}" class="timer-select">
                    <option value="">Quem vai executar?</option>
                    ${(window._equipeAtiva||[]).map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}
                  </select>
                  <button class="timer-go" onclick="iniciarCronometro('${t.id}')">▶ Iniciar</button>
                </div>
              </div>`}
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            ${(window._tempoTotalPorTarefa?.get(t.id) || 0) > 0
              ? `<span class="mono" style="font-size:11.5px;color:var(--terracotta);font-weight:500;">⏱ ${fmtHoras(window._tempoTotalPorTarefa.get(t.id))} no total</span>`
              : cronometroPorTarefaAtivo() ? `<span class="mono" style="font-size:11.5px;color:var(--graphite);opacity:.6;">sem tempo registrado</span>` : '<span></span>'}
            <button class="btn-ghost" style="font-size:11.5px;padding:0;" onclick="trazerTarefaParaTopo('${t.id}')">▲ pro topo</button>
          </div>
          <div class="move-row">
            ${STATUS_TAREFA.filter(c=>c.status!==col.status).map(c => `<button onclick="moverTarefaKanban('${t.id}','${c.status}')">→ ${c.label}</button>`).join('')}
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }).join('');
}

/* Clicar em qualquer parte do card abre a tarefa. Cliques em botões, links, campos
   (cronômetro, mover, remover, nome do projeto) continuam fazendo só o que fazem. */
function cliqueCardTarefa(e, id){
  if(e.target.closest('button, a, select, input, textarea, label, .timer-box')) return;
  if(window.getSelection && String(window.getSelection()).length > 0) return; // estava selecionando texto
  abrirModalEditarTarefa(id);
}

/* Arrastar e soltar no kanban (computador; no celular use os botões "→").
   Arrastar entre colunas muda o status; arrastar dentro da coluna reordena. */
let _tarefaArrastadaId = null;
let _arrastoDesde = 0;      // quando o arrasto atual começou (0 = ninguém arrastando)
let _renderAdiado = false;  // um recarregamento terminou durante o arrasto e a tela ficou pra depois
/* "Arrastando" expira em 30s por segurança: se por algum motivo o navegador não avisar
   que o arrasto terminou, a tela não pode ficar congelada pra sempre. */
function arrastoEmAndamento(){ return _arrastoDesde > 0 && (Date.now() - _arrastoDesde) < 30000; }
function arrastoTerminou(){
  _arrastoDesde = 0;
  if(_renderAdiado){ _renderAdiado = false; renderTarefas(); }
}
function dragStartTarefa(e, id){
  _tarefaArrastadaId = id;
  _arrastoDesde = Date.now();
  e.dataTransfer.effectAllowed = 'move';
  e.currentTarget.classList.add('dragging');
}
function dragEndTarefa(e){
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.drop-marca').forEach(el => el.classList.remove('drop-marca'));
  arrastoTerminou();
}

/* Ordena a lista em memória do mesmo jeito que o banco (ordem manual, vazios por último,
   desempate pela data de criação) — pra tela já mostrar a nova ordem sem esperar o servidor. */
function reordenarTarefasEmMemoria(){
  (window._tarefas||[]).sort((a,b) => {
    const x = a.ordem_manual, y = b.ordem_manual;
    if(x==null && y!=null) return 1;
    if(x!=null && y==null) return -1;
    if(x!==y && x!=null) return x - y;
    return String(a.criado_em||'').localeCompare(String(b.criado_em||''));
  });
}
function dragOverColuna(e, col){
  e.preventDefault();
  col.classList.add('drag-over');

  // Marca visualmente onde a tarefa vai cair
  document.querySelectorAll('.drop-marca').forEach(el => el.classList.remove('drop-marca'));
  const alvo = cardSobOPonteiro(col, e.clientY);
  if(alvo) alvo.classList.add('drop-marca');
}

/* Descobre sobre qual card o ponteiro está, pra saber onde inserir */
function cardSobOPonteiro(col, y){
  const cards = [...col.querySelectorAll('.task-card:not(.dragging):not(.etapa-compacta)')];
  for(const card of cards){
    const caixa = card.getBoundingClientRect();
    if(y < caixa.top + caixa.height/2) return card;
  }
  return null;
}

async function dropColuna(e, status, col){
  e.preventDefault();
  col.classList.remove('drag-over');
  document.querySelectorAll('.drop-marca').forEach(el => el.classList.remove('drop-marca'));
  if(!_tarefaArrastadaId) return;

  const id = _tarefaArrastadaId;
  _tarefaArrastadaId = null;
  _arrastoDesde = 0;
  _renderAdiado = false; // vamos redesenhar já, logo abaixo

  // Descobre a nova posição dentro da coluna
  const cardAlvo = cardSobOPonteiro(col, e.clientY);
  const idsNaColuna = [...col.querySelectorAll('.task-card')]
    .map(c => c.dataset.tarefaId)
    .filter(tid => tid && tid !== id);

  const posicao = cardAlvo ? idsNaColuna.indexOf(cardAlvo.dataset.tarefaId) : idsNaColuna.length;
  idsNaColuna.splice(posicao < 0 ? idsNaColuna.length : posicao, 0, id);

  // Monta só o que de fato mudou (ordem da coluna espaçada de 100 em 100 pra sobrar folga,
  // e o status do card arrastado). Uma gravação por tarefa, não duas.
  const porId = new Map((window._tarefas||[]).map(t => [t.id, t]));
  const escritas = [];
  idsNaColuna.forEach((tid, i) => {
    const t = porId.get(tid);
    if(!t) return;
    const mudancas = {};
    if(t.ordem_manual !== (i+1) * 100) mudancas.ordem_manual = (i+1) * 100;
    if(tid === id && t.status !== status){
      mudancas.status = status;
      if(status==='concluida') mudancas.concluida_em = new Date().toISOString();
    }
    if(Object.keys(mudancas).length === 0) return;
    Object.assign(t, mudancas);          // já vale na tela, sem esperar o servidor
    escritas.push({ tid, mudancas });
  });

  reordenarTarefasEmMemoria();
  renderTarefas();
  if(escritas.length === 0) return;

  const resultados = await Promise.all(escritas.map(w => sb.from('tarefas').update(w.mudancas).eq('id', w.tid)));
  const falhou = resultados.find(r => r && r.error);
  if(falhou){
    checarErro(falhou, 'mover tarefa');
    loadTarefas();   // desfaz a mudança otimista mostrando o que realmente está salvo
    return;
  }
  loadTarefas();     // em segundo plano: atualiza avisos de prazo e totais
}

const STATUS_PILL_COR = { pendente:'var(--clay)', em_andamento:'var(--terracotta)', concluida:'var(--sage)' };

function renderListaFlatTarefas(){
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const tarefasVisiveis = tarefasFiltradas().slice().sort((a,b) => {
    if(!a.prazo) return 1; if(!b.prazo) return -1;
    return new Date(a.prazo) - new Date(b.prazo);
  });
  const respPorTarefa = window._respPorTarefa || new Map();
  const cont = document.getElementById('listaFlatTarefas');

  if(tarefasVisiveis.length===0){ cont.innerHTML = '<p class="muted" style="padding:16px;">Nenhuma tarefa nesse filtro.</p>'; return; }

  const linhaTarefa = (t) => {
    const atrasada = t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') < hoje;
    const resp = (respPorTarefa.get(t.id) || []).join(', ');
    const tempoTotal = window._tempoTotalPorTarefa?.get(t.id) || 0;
    return `<div onclick="cliqueCardTarefa(event,'${t.id}')" style="display:grid;grid-template-columns:1fr auto auto auto auto auto;gap:12px;padding:11px 18px;align-items:center;border-bottom:1px solid var(--line);font-size:13.5px;cursor:pointer;">
      <div><p style="margin:0;">${esc(t.titulo)}</p><p style="margin:2px 0 0;font-size:12.5px;color:var(--graphite);">${esc(t.projetos?.nome||'')}${t.ambientes?.nome ? ` · ${esc(t.ambientes.nome)}` : ''}</p></div>
      <span style="font-size:12px;color:var(--graphite);">${esc(resp)||'—'}</span>
      <span class="mono" style="font-size:12px;color:${tempoTotal>0?'var(--terracotta)':'var(--graphite)'};white-space:nowrap;">${tempoTotal>0?fmtHoras(tempoTotal):'—'}</span>
      <span style="font-size:12px;color:${atrasada?'var(--alert)':'var(--graphite)'};white-space:nowrap;">${t.prazo?fmtDataBR(t.prazo):'—'}</span>
      <span class="pill" style="color:${atrasada?'var(--alert)':STATUS_PILL_COR[t.status]};border-color:${atrasada?'var(--alert)':STATUS_PILL_COR[t.status]};white-space:nowrap;">${atrasada?'Atrasada':STATUS_TAREFA_LABEL[t.status]}</span>
      <button class="edit-link" onclick="abrirModalEditarTarefa('${t.id}')">editar</button>
    </div>`;
  };

  const comAmbiente = tarefasVisiveis.filter(t => t.ambiente_id);
  const semAmbiente = tarefasVisiveis.filter(t => !t.ambiente_id);

  const grupos = new Map();
  comAmbiente.forEach(t => {
    const chave = `${t.projeto_id}|${t.etapa_id||'_'}|${t.ambiente_id}`;
    if(!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(t);
  });

  const cabecalho = `
    <div style="display:grid;grid-template-columns:1fr auto auto auto auto auto;gap:12px;padding:10px 18px;font-family:'IBM Plex Mono',monospace;font-size:11px;text-transform:uppercase;color:var(--graphite);border-bottom:1px solid var(--line);">
      <span>Tarefa / Projeto</span><span>Responsáveis</span><span>Tempo</span><span>Prazo</span><span>Status</span><span></span>
    </div>`;

  const gruposHtml = Array.from(grupos.entries()).map(([, itens]) => {
    const nomeProjeto = itens[0].projetos?.nome || '';
    const nomeEtapa = itens[0].etapa_id ? (window._etapaNomeGlobalMap?.get(itens[0].etapa_id) || '') : '';
    const nomeAmbiente = itens[0].ambientes?.nome || '';
    const concluidas = itens.filter(t => t.status==='concluida').length;
    const tituloGrupo = [nomeProjeto, nomeEtapa, nomeAmbiente].filter(Boolean).join(' · ');
    return `<details class="checklist-ambiente" style="margin-bottom:8px;">
      <summary class="checklist-ambiente-titulo">
        <span>${esc(tituloGrupo)}</span>
        <span class="checklist-ambiente-count ${concluidas===itens.length?'completo':''}">${concluidas}/${itens.length}</span>
      </summary>
      <div class="checklist-ambiente-corpo" style="padding:0;">${itens.map(linhaTarefa).join('')}</div>
    </details>`;
  }).join('');

  cont.innerHTML = `
    ${gruposHtml ? `<div style="margin-bottom:14px;">${gruposHtml}</div>` : ''}
    ${semAmbiente.length>0 ? cabecalho + semAmbiente.map(linhaTarefa).join('') : ''}
  `;
}

async function preencherEtapasAmbientesNovaTarefa(projetoId){
  const selEtapa = document.getElementById('ntEtapa');
  const selAmbiente = document.getElementById('ntAmbiente');
  if(!selEtapa || !selAmbiente) return;
  if(!projetoId){
    selEtapa.innerHTML = '<option value="">Sem etapa</option>';
    selAmbiente.innerHTML = '<option value="">Sem ambiente</option>';
    return;
  }
  const [{ data: etapas }, { data: ambientes }] = await Promise.all([
    sb.from('etapas').select('id,nome').eq('projeto_id', projetoId).order('ordem'),
    sb.from('ambientes').select('id,nome').eq('projeto_id', projetoId).order('ordem'),
  ]);
  selEtapa.innerHTML = '<option value="">Sem etapa</option>' + (etapas||[]).map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join('');
  selAmbiente.innerHTML = '<option value="">Sem ambiente</option>' + (ambientes||[]).map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join('');
}
async function criarTarefaGlobal(e){
  e.preventDefault();
  const titulo = document.getElementById('ntTitulo').value.trim();
  const projetoId = document.getElementById('ntProjeto').value;
  if(!titulo) return;
  const s43 = await temSchema43();
  const novaTarefa = {
    titulo, projeto_id: projetoId || null,
    etapa_id: document.getElementById('ntEtapa')?.value || null,
    ambiente_id: document.getElementById('ntAmbiente')?.value || null,
    prioridade: document.getElementById('ntPrioridade')?.value || 'normal',
    prazo: document.getElementById('ntPrazo').value || null,
    data_inicio: document.getElementById('ntDataInicio').value || null,
    terceirizado: document.getElementById('ntTerceirizado').checked,
  };
  // Descrição vai para Observação, que só existe depois do schema 43.
  const descricao = document.getElementById('ntDescricao')?.value.trim();
  if(s43 && descricao) novaTarefa.observacao = descricao;
  const { data: tarefa } = await sb.from('tarefas').insert(novaTarefa).select('id').single();

  const chips = Array.from(document.querySelectorAll('#ntResponsaveis .chip.on')).map(c => c.dataset.id);
  if(tarefa && chips.length>0){
    await sb.from('tarefas_responsaveis').insert(chips.map(equipeId => ({ tarefa_id: tarefa.id, equipe_id: equipeId })));
  }
  e.target.reset();
  document.querySelectorAll('#ntResponsaveis .chip').forEach(c => c.classList.remove('on'));
  toggleForm('formNovaTarefa', false);
  loadTarefas();
}
async function moverTarefaKanban(id, status){
  const mudancas = { status };
  if(status==='concluida') mudancas.concluida_em = new Date().toISOString();
  const t = (window._tarefas||[]).find(x => x.id === id);
  if(t){ Object.assign(t, mudancas); renderTarefas(); }   // muda na tela na hora
  const r = await sb.from('tarefas').update(mudancas).eq('id', id);
  if(checarErro(r, 'mover tarefa')){ loadTarefas(); return; }
  loadTarefas();
}
async function excluirTarefaKanban(id){
  await excluirComConfirmacao('tarefas', id, 'essa tarefa', () => loadTarefas());
}

/* ---- Card compacto de etapa no kanban de Tarefas: abre a lista completa em modal ---- */
async function abrirModalEtapaTarefas(etapaId){
  const [{ data: tarefas }, { data: etapa }, { data: responsaveis }] = await Promise.all([
    sb.from('tarefas').select('id,titulo,status,terceirizado,prazo,ambiente_id,ordem_manual,concluida_em').eq('etapa_id', etapaId).eq('arquivada', false).order('ordem_manual',{ascending:true,nullsFirst:false}).order('criado_em',{ascending:true}),
    sb.from('etapas').select('id,nome,projeto_id,projetos(nome)').eq('id', etapaId).single(),
    sb.from('tarefas_responsaveis').select('tarefa_id,equipe(nome)'),
  ]);
  if(!etapa) return;

  const { data: ambientesProjeto } = await sb.from('ambientes').select('id,nome').eq('projeto_id', etapa.projeto_id).order('ordem');

  const respPorTarefa = new Map();
  (responsaveis||[]).forEach(r => {
    if(!r.equipe?.nome) return;
    const atual = respPorTarefa.get(r.tarefa_id) || [];
    atual.push(r.equipe.nome);
    respPorTarefa.set(r.tarefa_id, atual);
  });

  const lista = tarefas || [];
  const feitas = lista.filter(t => t.status === 'concluida');
  const pct = lista.length ? Math.round(feitas.length / lista.length * 100) : 0;
  const hoje = new Date(); hoje.setHours(0,0,0,0);

  const linha = t => {
    const resp = respPorTarefa.get(t.id) || [];
    const atrasada = t.status!=='concluida' && t.prazo && new Date(t.prazo+'T00:00:00') < hoje;
    return `<div class="checklist-item" data-tarefa-id="${t.id}" style="flex-wrap:wrap;" draggable="true" ondragstart="dragStartItemChecklist(event,'${t.id}','${etapaId}',${t.ambiente_id?`'${t.ambiente_id}'`:'null'})" ondragend="dragEndItemChecklist(event)">
      <input type="checkbox" ${t.status==='concluida'?'checked':''} onchange="toggleTarefaModalEtapa('${t.id}','${etapaId}', this.checked)" />
      <span class="${t.status==='concluida'?'done':''}" style="flex:1;min-width:120px;">${esc(t.titulo)}</span>
      ${resp.map(n => `<span class="badge line">${esc(n)}</span>`).join('')}
      ${atrasada ? '<span class="badge alert">Atrasada</span>' : ''}
      ${t.prazo ? `<span class="mono" style="font-size:11px;color:var(--graphite);">${fmtDataBR(t.prazo)}</span>` : ''}
      <button class="edit-link" onclick="abrirModalEditarTarefa('${t.id}')">editar</button>
      <button class="remove-link" onclick="excluirTarefaModalEtapa('${t.id}','${etapaId}')">×</button>
    </div>`;
  };

  // Agrupado por ambiente — igual na aba Etapas do projeto — em vez da lista
  // corrida de antes, que misturava todos os cômodos e ficava difícil de ler.
  const grupos = [...(ambientesProjeto||[]), { id:null, nome:'Geral' }]
    .filter(amb => {
      if(amb.id !== null) return true;
      const geral = lista.filter(t => !t.ambiente_id);
      return !((ambientesProjeto||[]).length > 0 && geral.length === 0);
    })
    .map(amb => {
      const itens = lista.filter(t => (t.ambiente_id||null) === amb.id);
      if(itens.length === 0) return '';
      const feitos = itens.filter(i=>i.status==='concluida');
      const pendentes = itens.filter(i=>i.status!=='concluida');
      const tudoFeito = feitos.length === itens.length && itens.length > 0;
      return `<details class="checklist-ambiente" ${tudoFeito ? '' : 'open'} ondragover="dragOverAmbienteChecklist(event,this)" ondragleave="dragLeaveAmbienteChecklist(event,this)" ondrop="dropAmbienteChecklist(event,'${etapaId}',${amb.id?`'${amb.id}'`:'null'},'${etapa.projeto_id}',this)">
        <summary class="checklist-ambiente-titulo">
          <span>${esc(amb.nome)}</span>
          <span class="checklist-ambiente-count ${tudoFeito ? 'completo' : ''}">${feitos.length}/${itens.length}</span>
        </summary>
        <div class="checklist-ambiente-corpo">
          <button type="button" class="btn-ghost" style="font-size:11.5px;padding:0;margin-bottom:8px;display:block;" onclick="aplicarChecklistConferencia('${etapaId}',${amb.id?`'${amb.id}'`:'null'},'${etapa.projeto_id}')">+ aplicar checklist de conferência</button>
          ${pendentes.map(linha).join('')}
          ${feitos.length > 0 ? `
            <details class="checklist-feitos">
              <summary>${feitos.length} concluído${feitos.length>1?'s':''}</summary>
              ${feitos.map(linha).join('')}
            </details>` : ''}
          <form class="checklist-add" onsubmit="adicionarItemChecklistModalEtapa(event,'${etapaId}',${amb.id?`'${amb.id}'`:'null'},'${etapa.projeto_id}')">
            <input placeholder="+ item" />
            <button class="btn-ghost" style="border:1px solid var(--line);border-radius:8px;">Add</button>
          </form>
        </div>
      </details>`;
    }).join('');

  abrirModal(`
    <p class="mono" style="font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--graphite);margin:0 0 2px;">${esc(etapa.projetos?.nome||'')}</p>
    <p class="label" style="margin-bottom:10px;font-size:17px;">${esc(etapa.nome)}</p>
    <div class="bar" style="margin-bottom:4px;"><div style="width:${pct}%"></div></div>
    <p class="barcaption" style="margin:0 0 16px;">${feitas.length}/${lista.length} concluídas</p>
    <div style="max-height:460px;overflow-y:auto;margin-bottom:6px;">
      ${lista.length===0 ? '<p class="muted" style="font-size:12.5px;">Nenhuma tarefa nessa etapa ainda.</p>' : `<div class="checklist-grid">${grupos}</div>`}
    </div>
    <div class="form-actions">
      <button type="button" class="btn-ghost" style="border:1px solid var(--line);border-radius:9px;" onclick="fecharModalEditar();navigate('projeto-detalhe',{projetoId:'${etapa.projeto_id}',aba:'etapas'});">Abrir etapa no projeto</button>
      <button type="button" class="btn-ghost" onclick="fecharModalEditar()">Fechar</button>
    </div>
  `, {largo:true});
}

/* Adiciona um item avulso ao checklist de um ambiente, direto no popup do Kanban */
async function adicionarItemChecklistModalEtapa(e, etapaId, ambienteId, projetoId){
  e.preventDefault();
  const input = e.target.querySelector('input');
  const titulo = input.value.trim();
  if(!titulo) return;
  const resultado = await sb.from('tarefas').insert({
    projeto_id: projetoId,
    etapa_id: etapaId,
    ambiente_id: ambienteId || null,
    titulo,
  });
  if(checarErro(resultado, 'adicionar item ao checklist')) return;
  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
  await loadTarefas();
  abrirModalEtapaTarefas(etapaId);
}

/* Aplica a lista padrão "Checklist de conferência" (cadastrada em Configurações)
   num ambiente dessa etapa — não duplica título que esse ambiente já tiver. */
async function aplicarChecklistConferencia(etapaId, ambienteId, projetoId){
  const { data: modelo } = await sb.from('checklist_modelo_itens').select('titulo').order('ordem');
  if(!modelo || modelo.length===0){
    alert('Ainda não tem nenhum item cadastrado no checklist de conferência.\nCadastre em Configurações → Checklist de conferência.');
    return;
  }

  let query = sb.from('tarefas').select('titulo').eq('etapa_id', etapaId);
  query = ambienteId ? query.eq('ambiente_id', ambienteId) : query.is('ambiente_id', null);
  const { data: existentes } = await query;
  const jaTem = new Set((existentes||[]).map(t => t.titulo));
  const novos = modelo.filter(m => !jaTem.has(m.titulo));

  if(novos.length===0){ alert('Esse ambiente já tem todos os itens do checklist de conferência.'); return; }

  const resultado = await sb.from('tarefas').insert(novos.map(m => ({
    projeto_id: projetoId, etapa_id: etapaId, ambiente_id: ambienteId || null, titulo: m.titulo,
  })));
  if(checarErro(resultado, 'aplicar checklist de conferência')) return;

  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
  await loadTarefas();
  const modal = document.getElementById('modalEditar');
  if(modal && !modal.classList.contains('hidden')) abrirModalEtapaTarefas(etapaId);
}

/* Reorganizar os itens do checklist (dentro da mesma etapa+ambiente): sobe ou desce
   um item, regravando a ordem de todo o grupo — mesma lógica do reordenar do Kanban. */
/* Arrastar um item do checklist — pra cima/baixo dentro do mesmo ambiente, ou pra outro
   ambiente (ou pra "Geral"), dentro da mesma etapa. Antes isso tinha umas setinhas ▲▼
   do lado de cada item, mas ficava poluído (já tem seta pra tudo quanto é lado nessa
   tela); agora é só arrastar e soltar na posição certa, igual já funciona no Kanban.
   No celular, sem arrastar, dá pra trocar de ambiente pelo "editar" do item. */
let _itemChecklistArrastado = null;
function dragStartItemChecklist(e, tarefaId, etapaId, ambienteAtual){
  _itemChecklistArrastado = { id: tarefaId, etapaId, ambienteAtual: ambienteAtual || null };
  e.dataTransfer.effectAllowed = 'move';
  e.currentTarget.classList.add('dragging');
}
function dragEndItemChecklist(e){
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.checklist-ambiente.drop-alvo').forEach(el => el.classList.remove('drop-alvo'));
  document.querySelectorAll('.checklist-item.drop-marca').forEach(el => el.classList.remove('drop-marca'));
}
/* Descobre sobre qual item do mesmo ambiente o ponteiro está, pra soltar bem ali.
   Só considera os itens pendentes (filhos diretos do corpo) — os já concluídos ficam
   escondidos dentro do acordeão "concluídos" e não entram na reordenação visível. */
function itemChecklistSobOPonteiro(corpo, y){
  const itens = [...corpo.querySelectorAll(':scope > .checklist-item:not(.dragging)')];
  for(const it of itens){
    const caixa = it.getBoundingClientRect();
    if(y < caixa.top + caixa.height/2) return it;
  }
  return null;
}
function dragOverAmbienteChecklist(e, el){
  if(!_itemChecklistArrastado) return;
  e.preventDefault();
  el.classList.add('drop-alvo');
  document.querySelectorAll('.checklist-item.drop-marca').forEach(x => x.classList.remove('drop-marca'));
  const corpo = el.querySelector('.checklist-ambiente-corpo');
  const alvo = corpo && itemChecklistSobOPonteiro(corpo, e.clientY);
  if(alvo) alvo.classList.add('drop-marca');
}
function dragLeaveAmbienteChecklist(e, el){
  el.classList.remove('drop-alvo');
}
async function dropAmbienteChecklist(e, etapaId, ambienteDestino, projetoId, el){
  e.preventDefault();
  el.classList.remove('drop-alvo');
  document.querySelectorAll('.checklist-item.drop-marca').forEach(x => x.classList.remove('drop-marca'));
  const arrastado = _itemChecklistArrastado;
  _itemChecklistArrastado = null;
  if(!arrastado || arrastado.etapaId !== etapaId) return;

  const corpo = el.querySelector('.checklist-ambiente-corpo');
  const alvo = corpo && itemChecklistSobOPonteiro(corpo, e.clientY);
  const idsNoGrupo = corpo
    ? [...corpo.querySelectorAll(':scope > .checklist-item')].map(it => it.dataset.tarefaId).filter(id => id && id !== arrastado.id)
    : [];
  const posicao = alvo ? idsNoGrupo.indexOf(alvo.dataset.tarefaId) : idsNoGrupo.length;
  idsNoGrupo.splice(posicao < 0 ? idsNoGrupo.length : posicao, 0, arrastado.id);

  await moverItemChecklistParaPosicao(arrastado.id, etapaId, ambienteDestino, idsNoGrupo);
}
async function moverItemChecklistParaPosicao(tarefaId, etapaId, ambienteDestino, idsEmOrdem){
  const atualizacoes = idsEmOrdem.map((id, idx) => {
    const mudanca = { ordem_manual: (idx+1)*100 };
    if(id === tarefaId) mudanca.ambiente_id = ambienteDestino || null;
    return sb.from('tarefas').update(mudanca).eq('id', id);
  });
  const resultados = await Promise.all(atualizacoes);
  const comErro = resultados.find(r => r && r.error);
  if(comErro && checarErro(comErro, 'reordenar checklist')) return;
  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
  await loadTarefas();
  const modal = document.getElementById('modalEditar');
  if(modal && !modal.classList.contains('hidden')) abrirModalEtapaTarefas(etapaId);
}

async function toggleTarefaModalEtapa(tarefaId, etapaId, marcado){
  const resultado = await sb.from('tarefas').update({
    status: marcado ? 'concluida' : 'pendente',
    concluida_em: marcado ? new Date().toISOString() : null,
  }).eq('id', tarefaId);
  if(checarErro(resultado, 'atualizar tarefa')) return;
  await loadTarefas();
  abrirModalEtapaTarefas(etapaId);
}

async function excluirTarefaModalEtapa(tarefaId, etapaId){
  const excluiu = await excluirComConfirmacao('tarefas', tarefaId, 'essa tarefa', null);
  if(!excluiu) return;
  await loadTarefas();
  abrirModalEtapaTarefas(etapaId);
}
async function iniciarCronometro(tarefaId){
  const sel = document.getElementById('sel-eq-'+tarefaId);
  const equipeId = sel ? sel.value : null;
  if(!equipeId){
    const temEquipe = (window._equipeAtiva||[]).length > 0;
    alert(temEquipe
      ? 'Escolhe quem vai executar essa tarefa antes de iniciar o cronômetro.'
      : 'Cadastre pelo menos uma pessoa ativa em "Equipe" antes de usar o cronômetro.');
    if(sel) sel.focus();
    return;
  }
  // 1.2 — uma pessoa não pode ter dois cronômetros rodando ao mesmo tempo,
  // senão o mesmo período conta duas vezes (na tarefa e na etapa, por exemplo).
  const { data: jaRodando } = await sb.from('tarefas_tempo')
    .select('id, etapas(nome), tarefas(titulo)')
    .eq('equipe_id', equipeId).is('fim', null).maybeSingle();
  if(jaRodando){
    const onde = jaRodando.etapas?.nome || jaRodando.tarefas?.titulo || 'outro lugar';
    if(!confirm(`Essa pessoa já tem um cronômetro rodando em "${onde}". Parar aquele e começar esse?`)) return;
    await sb.from('tarefas_tempo').update({ fim: new Date().toISOString() }).eq('id', jaRodando.id);
  }

  const resultado = await sb.from('tarefas_tempo').insert({ tarefa_id: tarefaId, equipe_id: equipeId, inicio: new Date().toISOString() });
  if(checarErro(resultado, 'iniciar cronômetro')) return;
  // Já que você começou a trabalhar nela agora, ela sobe pro topo da coluna sozinha
  const r = await sb.from('tarefas').update({ ordem_manual: -Date.now() }).eq('id', tarefaId);
  if(checarErro(r, 'reordenar tarefa')) return;
  loadTarefas();
  carregarCronometrosGlobais();
}
async function trazerTarefaParaTopo(tarefaId){
  const ordem = -Date.now();
  const t = (window._tarefas||[]).find(x => x.id === tarefaId);
  if(t){ t.ordem_manual = ordem; reordenarTarefasEmMemoria(); renderTarefas(); }
  const resultado = await sb.from('tarefas').update({ ordem_manual: ordem }).eq('id', tarefaId);
  checarErro(resultado, 'trazer tarefa para o topo');
  loadTarefas();
}
async function pararCronometro(tempoId){
  const resultado = await sb.from('tarefas_tempo').update({ fim: new Date().toISOString() }).eq('id', tempoId);
  if(checarErro(resultado, 'parar cronômetro')) return;
  loadTarefas();
  carregarCronometrosGlobais();
}

/* ================= FINANCEIRO ================= */
const CORES = { pago:'#5C6E5A', pendente:'#9C6B4F', atrasado:'#8B3A2B' };
function statusEfetivo(p){
  if(p.status==='pago') return 'pago';
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  return new Date(p.vencimento+'T00:00:00') < hoje ? 'atrasado' : 'pendente';
}

let periodoFinanceiroAtual = 'mes';
let abaFinanceiraAtual = 'visao';

function trocarAbaFinanceiro(tab){
  // 4.9 — "Comissões RT" do menu lateral abre Entradas filtrada em comissões;
  // não existe aba própria de comissões na página.
  const tabReal = tab==='comissoes' ? 'receber' : tab;
  marcarSubmenuAtivo('financeiro', tab);
  abaFinanceiraAtual = tabReal;
  document.querySelectorAll('.fin-tabcontent').forEach(el => el.classList.toggle('hidden', el.id !== 'fintab-'+tabReal));
  if(tab==='visao') loadFluxoCaixa();
  if(tab==='receber') loadEntradas();
  if(tab==='comissoes'){ filtroTipoEntradaAtual = 'comissao'; document.querySelectorAll('#filtroTipoEntrada button').forEach(b => b.classList.toggle('on', b.dataset.tipo==='comissao')); loadEntradas(); }
  if(tab==='despesas') loadDespesas();
  if(tab==='projetos') loadFinanceiroPorProjeto();
}

function mudarPeriodoFinanceiro(periodo){
  periodoFinanceiroAtual = periodo;
  document.querySelectorAll('#filtroPeriodoFin button').forEach(b => b.classList.toggle('on', b.dataset.periodo===periodo));
  trocarAbaFinanceiro(abaFinanceiraAtual);
}

/* Devolve o intervalo de datas do período escolhido (null = sem limite) */
function intervaloPeriodoFinanceiro(){
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const ano = hoje.getFullYear(), mes = hoje.getMonth();
  if(periodoFinanceiroAtual === 'semana'){
    const inicioSemana = new Date(hoje); inicioSemana.setDate(hoje.getDate() - hoje.getDay());
    const fimSemana = new Date(inicioSemana); fimSemana.setDate(inicioSemana.getDate() + 6);
    return { de: dataLocalISO(inicioSemana), ate: dataLocalISO(fimSemana) };
  }
  if(periodoFinanceiroAtual === 'mes')
    return { de: dataLocalISO(new Date(ano, mes, 1)), ate: dataLocalISO(new Date(ano, mes+1, 0)) };
  if(periodoFinanceiroAtual === 'mes_passado')
    return { de: dataLocalISO(new Date(ano, mes-1, 1)), ate: dataLocalISO(new Date(ano, mes, 0)) };
  if(periodoFinanceiroAtual === 'trimestre')
    return { de: dataLocalISO(new Date(ano, mes-2, 1)), ate: dataLocalISO(new Date(ano, mes+1, 0)) };
  if(periodoFinanceiroAtual === 'ano')
    return { de: `${ano}-01-01`, ate: `${ano}-12-31` };
  return { de: null, ate: null };
}

/* Filtra uma lista pelo campo de data, respeitando o período escolhido */
function filtrarPorPeriodo(lista, campoData){
  const { de, ate } = intervaloPeriodoFinanceiro();
  if(!de) return lista;
  return (lista||[]).filter(item => {
    const d = item[campoData];
    return d && d >= de && d <= ate;
  });
}

function statusEfetivoGenerico(item){
  if(item.status==='pago') return 'pago';
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  return new Date(item.vencimento+'T00:00:00') < hoje ? 'atrasado' : 'pendente';
}

async function loadFluxoCaixa(){
  await ensureChartJs();
  renderPainelHoje();
  const [{ data: parcelas }, { data: despesas }, { data: comissoes }, { data: despesasFixas }, { data: configData }, { data: socios }] = await Promise.all([
    sb.from('financeiro_parcelas').select('valor,vencimento,status'),
    sb.from('despesas').select('valor,vencimento,status,categoria,despesa_fixa_id'),
    sb.from('comissoes_rt').select('valor,status,data_recebimento,data_prevista'),
    sb.from('despesas_fixas').select('id,valor,dia_vencimento,ativa').eq('ativa', true),
    sb.from('config_financeiro').select('meta_mensal').eq('id', 1).maybeSingle(),
    sb.from('socios').select('*').order('ordem'),
  ]);
  const metaMensal = Number(configData?.meta_mensal || 0);
  window._metaMensalAtual = metaMensal;

  // Cards do topo (Entradas/Saídas/Saldo/Divisão por sócia) respeitam o filtro de
  // período escolhido ali em cima — diferente do histórico mensal mais abaixo,
  // que mostra sempre a linha do tempo completa.
  const parcelasPeriodo = filtrarPorPeriodo(parcelas||[], 'vencimento');
  const despesasPeriodo = filtrarPorPeriodo(despesas||[], 'vencimento');
  const comissoesRecebidasPeriodo = filtrarPorPeriodo((comissoes||[]).filter(c=>c.status==='recebido'), 'data_recebimento');

  let entradas = 0;
  parcelasPeriodo.forEach(p => { if(statusEfetivoGenerico(p)==='pago') entradas += Number(p.valor); });
  comissoesRecebidasPeriodo.forEach(c => { entradas += Number(c.valor); });
  let saidas = 0;
  despesasPeriodo.forEach(d => { if(statusEfetivoGenerico(d)==='pago') saidas += Number(d.valor); });
  const saldo = entradas - saidas;

  document.getElementById('fluxoResumo').innerHTML = `
    <div class="card"><p class="label">Entradas (recebido)</p><p style="font-size:20px;font-weight:600;color:${CORES.pago};">${fmtMoeda(entradas)}</p></div>
    <div class="card"><p class="label">Saídas (pago)</p><p style="font-size:20px;font-weight:600;color:${CORES.atrasado};">${fmtMoeda(saidas)}</p></div>
    <div class="card"><p class="label">Saldo</p><p style="font-size:20px;font-weight:600;color:${saldo>=0?CORES.pago:CORES.atrasado};">${fmtMoeda(saldo)}</p></div>`;

  document.getElementById('blocoDivisaoSocios').innerHTML = (socios||[]).length===0
    ? '<p class="muted" style="margin:0;">Nenhuma sócia cadastrada ainda — configure em Configurações → Divisão financeira.</p>'
    : `<div class="grid" style="grid-template-columns:repeat(${socios.length},1fr);gap:14px;">
        ${socios.map(s => `
          <div>
            <p class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);margin:0 0 4px;">${esc(s.nome)} · ${s.percentual}%</p>
            <p style="font-size:19px;font-weight:600;font-family:'Space Grotesk',sans-serif;margin:0;color:var(--terracotta);">${fmtMoeda(entradas * (Number(s.percentual)/100))}</p>
          </div>`).join('')}
      </div>
      <p class="muted" style="font-size:11.5px;margin:12px 0 0;">Metade de tudo que entrou (honorários + comissões) no período selecionado ali em cima.</p>`;

  const meses = new Map();
  const addAoMes = (dataStr, campo, valor) => {
    const d = new Date(dataStr+'T00:00:00');
    const chave = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
    const label = d.toLocaleDateString('pt-BR',{month:'short',year:'2-digit'});
    const atual = meses.get(chave) || { mes:label, entradas:0, saidas:0 };
    atual[campo] += valor;
    meses.set(chave, atual);
  };
  (parcelas||[]).forEach(p => { if(statusEfetivoGenerico(p)==='pago') addAoMes(p.vencimento, 'entradas', Number(p.valor)); });
  (comissoes||[]).forEach(c => { if(c.status==='recebido' && c.data_recebimento) addAoMes(c.data_recebimento, 'entradas', Number(c.valor)); });
  (despesas||[]).forEach(d => { if(statusEfetivoGenerico(d)==='pago') addAoMes(d.vencimento, 'saidas', Number(d.valor)); });

  const dadosMeses = Array.from(meses.entries()).sort(([a],[b]) => a.localeCompare(b)).map(([chave,v]) => ({ chave, ...v }));

  // Meta do mês atual
  const hoje = new Date();
  const chaveMesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth()+1).padStart(2,'0')}`;
  const entradasMesAtual = meses.get(chaveMesAtual)?.entradas || 0;
  const pctMeta = metaMensal>0 ? Math.min(100, Math.round((entradasMesAtual/metaMensal)*100)) : 0;
  document.getElementById('blocoMetaMensal').innerHTML = metaMensal>0 ? `
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;">
      <span style="font-size:22px;font-weight:600;font-family:'Space Grotesk',sans-serif;color:${pctMeta>=100?'var(--sage)':'var(--terracotta)'};">${fmtMoeda(entradasMesAtual)}</span>
      <span class="muted">de ${fmtMoeda(metaMensal)} (${pctMeta}%)</span>
    </div>
    <div class="bar"><div style="width:${pctMeta}%;background:${pctMeta>=100?'var(--sage)':'var(--terracotta)'};"></div></div>
  ` : `<p class="muted" style="margin:0;">Nenhuma meta mensal definida ainda — clique em "editar meta" pra configurar.</p>`;

  if(charts.fluxo) charts.fluxo.destroy();
  charts.fluxo = new Chart(document.getElementById('chartFluxo'), {
    type:'bar',
    data:{ labels: dadosMeses.map(d=>d.mes),
      datasets:[
        { label:'Entradas', data: dadosMeses.map(d=>d.entradas), backgroundColor: CORES.pago },
        { label:'Saídas', data: dadosMeses.map(d=>d.saidas), backgroundColor: CORES.atrasado },
      ]},
    options:{responsive:true, plugins:{legend:{labels:{font:{size:11}}}}, scales:{x:{grid:{display:false}},y:{grid:{color:'#EFEAE1'}}}}
  });

  document.getElementById('tabelaMensalFinanceiro').innerHTML = dadosMeses.length===0
    ? '<tr><td colspan="4" class="muted">Nenhum dado ainda.</td></tr>'
    : dadosMeses.slice().reverse().map(d => {
      const lucro = d.entradas - d.saidas;
      return `<tr>
        <td style="text-transform:capitalize;">${d.mes}</td>
        <td style="color:${CORES.pago};">${fmtMoeda(d.entradas)}</td>
        <td style="color:${CORES.atrasado};">${fmtMoeda(d.saidas)}</td>
        <td style="font-weight:600;color:${lucro>=0?CORES.pago:CORES.atrasado};">${fmtMoeda(lucro)}</td>
      </tr>`;
    }).join('');

  renderPrevistoFinanceiro(parcelas || [], despesas || [], comissoes || [], despesasFixas || []);
  renderDRE(parcelas || [], despesas || [], comissoes || []);
}

/* Previsto dos próximos 6 meses: pendências por vencimento, atrasado no mês
   atual e despesas fixas projetadas sem lançar nada de verdade. */
function renderPrevistoFinanceiro(parcelas, despesas, comissoes, despesasFixas){
  const cont = document.getElementById('blocoPrevistoFinanceiro');
  if(!cont) return;
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const hojeStr = dataLocalISO(hoje);
  const mesesPrev = [];
  for(let i = 0; i < 6; i++){
    const d = new Date(hoje.getFullYear(), hoje.getMonth() + i, 1);
    mesesPrev.push({
      chave: `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`,
      label: d.toLocaleDateString('pt-BR',{month:'short',year:'2-digit'}),
      receber: 0, pagar: 0, atrasadoReceber: 0, atrasadoPagar: 0,
    });
  }
  const indiceMes = dataStr => {
    if(!dataStr) return 0;
    const chave = String(dataStr).slice(0,7);
    if(chave <= mesesPrev[0].chave) return 0;
    const idx = mesesPrev.findIndex(m => m.chave === chave);
    return idx === -1 ? null : idx;
  };
  parcelas.forEach(p => {
    if(p.status === 'pago') return;
    const idx = indiceMes(p.vencimento);
    if(idx === null) return;
    mesesPrev[idx].receber += Number(p.valor || 0);
    if(p.vencimento && p.vencimento < hojeStr) mesesPrev[idx].atrasadoReceber += Number(p.valor || 0);
  });
  comissoes.forEach(c => {
    if(c.status === 'recebido') return;
    const idx = indiceMes(c.data_prevista);
    if(idx === null) return;
    mesesPrev[idx].receber += Number(c.valor || 0);
    if(c.data_prevista && c.data_prevista < hojeStr) mesesPrev[idx].atrasadoReceber += Number(c.valor || 0);
  });
  despesas.forEach(d => {
    if(d.status === 'pago') return;
    const idx = indiceMes(d.vencimento);
    if(idx === null) return;
    mesesPrev[idx].pagar += Number(d.valor || 0);
    if(d.vencimento && d.vencimento < hojeStr) mesesPrev[idx].atrasadoPagar += Number(d.valor || 0);
  });
  const fixasLancadas = new Set((despesas || [])
    .filter(d => d.despesa_fixa_id && d.vencimento)
    .map(d => `${d.despesa_fixa_id}|${String(d.vencimento).slice(0,7)}`));
  (despesasFixas || []).forEach(f => {
    mesesPrev.forEach(m => {
      if(!fixasLancadas.has(`${f.id}|${m.chave}`)) m.pagar += Number(f.valor || 0);
    });
  });

  let acumulado = 0;
  cont.innerHTML = `
    <table>
      <thead><tr><th>Mês</th><th style="text-align:right;">A receber</th><th style="text-align:right;">A pagar</th><th style="text-align:right;">Saldo do mês</th><th style="text-align:right;">Acumulado</th></tr></thead>
      <tbody>
      ${mesesPrev.map(m => {
        const saldoMes = m.receber - m.pagar;
        acumulado += saldoMes;
        const notas = [
          m.atrasadoReceber ? `inclui ${fmtMoeda(m.atrasadoReceber)} atrasado a receber` : '',
          m.atrasadoPagar ? `inclui ${fmtMoeda(m.atrasadoPagar)} atrasado a pagar` : '',
        ].filter(Boolean).join(' · ');
        return `<tr>
          <td style="text-transform:capitalize;"><b>${m.label}</b>${notas ? `<div class="muted" style="font-size:11px;text-transform:none;">${notas}</div>` : ''}</td>
          <td style="text-align:right;">${fmtMoeda(m.receber)}</td>
          <td style="text-align:right;">${fmtMoeda(m.pagar)}</td>
          <td style="text-align:right;font-weight:600;color:${saldoMes>=0?CORES.pago:CORES.atrasado};">${fmtMoeda(saldoMes)}</td>
          <td style="text-align:right;">${fmtMoeda(acumulado)}</td>
        </tr>`;
      }).join('')}
      </tbody>
    </table>`;
}

/* DRE simples do ano corrente, pelo realizado: honorários, comissões e
   despesas pagas agrupadas por categoria. */
function renderDRE(parcelas, despesas, comissoes){
  const cont = document.getElementById('blocoDRE');
  if(!cont) return;
  const ano = new Date().getFullYear();
  document.getElementById('tituloDRE').textContent = `DRE simples · ${ano}`;
  const noAno = dataStr => dataStr && String(dataStr).slice(0,4) === String(ano);
  const honorarios = parcelas
    .filter(p => p.status === 'pago' && noAno(p.vencimento))
    .reduce((t,p) => t + Number(p.valor || 0), 0);
  const comissoesRecebidas = comissoes
    .filter(c => c.status === 'recebido' && noAno(c.data_recebimento))
    .reduce((t,c) => t + Number(c.valor || 0), 0);
  const porCategoria = new Map();
  despesas
    .filter(d => d.status === 'pago' && noAno(d.vencimento))
    .forEach(d => {
      const cat = d.categoria || 'Sem categoria';
      porCategoria.set(cat, (porCategoria.get(cat) || 0) + Number(d.valor || 0));
    });
  const categorias = [...porCategoria.entries()].sort((a,b) => b[1] - a[1]);
  const totalDespesas = categorias.reduce((t,[,v]) => t + v, 0);
  const resultado = honorarios + comissoesRecebidas - totalDespesas;
  window._dreAtual = { ano, honorarios, comissoesRecebidas, categorias, resultado };

  const linha = (rot, valor, negrito) => `
    <div style="display:flex;justify-content:space-between;gap:10px;padding:5px 0;font-size:13.5px;${negrito?'font-weight:700;':''}">
      <span>${esc(rot)}</span><span>${valor}</span>
    </div>`;
  cont.innerHTML =
    linha('Honorários recebidos', fmtMoeda(honorarios)) +
    linha('Comissões RT recebidas', fmtMoeda(comissoesRecebidas)) +
    (categorias.length === 0
      ? '<p class="muted" style="margin:6px 0;">Nenhuma despesa paga neste ano ainda.</p>'
      : categorias.map(([cat, v]) => linha(`Despesas · ${cat}`, '-' + fmtMoeda(v))).join('')) +
    `<div style="border-top:1px solid var(--line);margin-top:8px;padding-top:8px;">
       ${linha('Resultado do ano', `<span style="color:${resultado>=0?CORES.pago:CORES.atrasado};">${fmtMoeda(resultado)}</span>`, true)}
     </div>`;
}

function exportarDRE(){
  const dre = window._dreAtual;
  if(!dre) return;
  const valor = v => Number(v || 0).toFixed(2).replace('.', ',');
  const linhas = [
    `DRE simples SAMI Arquitetura;${dre.ano}`,
    `Honorários recebidos;${valor(dre.honorarios)}`,
    `Comissões RT recebidas;${valor(dre.comissoesRecebidas)}`,
    ...dre.categorias.map(([cat, v]) => `Despesas - ${cat};-${valor(v)}`),
    `Resultado do ano;${valor(dre.resultado)}`,
  ];
  const blob = new Blob(['\ufeff' + linhas.join('\n')], { type:'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dre-sami-${dre.ano}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function editarMetaMensal(){
  const atual = window._metaMensalAtual || 0;
  const novoValor = prompt('Meta de faturamento por mês (R$):', atual>0 ? String(atual).replace('.',',') : '');
  if(novoValor===null) return;
  const valor = parseValorBR(novoValor);
  if(isNaN(valor) || valor<0){ alert('Digita um valor válido.'); return; }
  const resultado = await sb.from('config_financeiro').update({ meta_mensal: valor }).eq('id', 1);
  if(checarErro(resultado, 'salvar meta')) return;
  loadFluxoCaixa();
}

let filtroTipoEntradaAtual = 'todas';
// 4.6 — Entradas começa em "A receber": o menu "A receber" não mostra mais pago junto.
let filtroStatusEntradaAtual = 'a_receber';

function filtrarTipoEntrada(tipo){
  filtroTipoEntradaAtual = tipo;
  document.querySelectorAll('#filtroTipoEntrada button').forEach(b => b.classList.toggle('on', b.dataset.tipo===tipo));
  renderEntradas();
}

function filtrarStatusEntrada(status){
  filtroStatusEntradaAtual = status;
  document.querySelectorAll('#filtroStatusEntrada button').forEach(b => b.classList.toggle('on', b.dataset.status===status));
  renderEntradas();
}

/* Honorários de projeto (financeiro_parcelas) e comissões RT juntos numa única
   lista — cada lançamento carrega um "tipo" pra poder filtrar/exibir os dois
   juntos ou separados, sem duplicar tabela, resumo ou gráficos. */
async function loadEntradas(){
  await ensureChartJs();
  document.getElementById('fgProjeto').dataset.opcional = 'false';
  document.getElementById('crProjeto').dataset.opcional = 'true';
  await preencherSelectProjetos('fgProjeto', 'crProjeto');

  const [{ data: parcelas }, { data: comissoes }, { data: fornecedores }] = await Promise.all([
    sb.from('financeiro_parcelas').select('id,descricao,valor,vencimento,status,forma_pagamento,data_pagamento,projeto_id,projetos(nome,clientes(nome_completo))').order('vencimento', { ascending: true }),
    sb.from('comissoes_rt').select('*, projetos(nome), fornecedores(nome)').order('data_prevista',{ascending:true,nullsFirst:false}),
    sb.from('fornecedores').select('id,nome').order('nome'),
  ]);

  document.getElementById('crFornecedor').innerHTML = '<option value="">Sem fornecedor vinculado</option>' +
    (fornecedores||[]).map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('');

  const honorarios = (parcelas||[]).map(p => ({
    tipo: 'honorario',
    id: p.id,
    descricao: p.descricao || 'Parcela',
    projetoNome: p.projetos?.nome || '',
    data: p.vencimento,
    valor: Number(p.valor),
    status: statusEfetivo(p),
  }));
  const comissoesTagged = (comissoes||[]).map(c => ({
    tipo: 'comissao',
    id: c.id,
    descricao: (c.descricao || 'Comissão') + (c.fornecedores?.nome ? ` · ${c.fornecedores.nome}` : ''),
    projetoNome: c.projetos?.nome || '',
    data: c.data_recebimento || c.data_prevista,
    valor: Number(c.valor),
    status: c.status==='recebido' ? 'pago' : 'pendente',
  }));

  window._entradasTodas = [...honorarios, ...comissoesTagged];
  renderEntradas();
}

function renderEntradas(){
  const todas = window._entradasTodas || [];
  const porTipo = filtroTipoEntradaAtual==='todas' ? todas : todas.filter(item => item.tipo===filtroTipoEntradaAtual);
  // Resumo e gráficos usam tudo do período; a tabela usa o filtro de status.
  const listaBase = filtrarPorPeriodo(porTipo, 'data');
  const lista = filtroStatusEntradaAtual==='a_receber' ? listaBase.filter(i => i.status!=='pago')
    : filtroStatusEntradaAtual==='recebido' ? listaBase.filter(i => i.status==='pago')
    : listaBase;

  let recebido=0, pendente=0, atrasado=0;
  listaBase.forEach(item => {
    if(item.status==='pago') recebido += item.valor;
    else if(item.status==='atrasado') atrasado += item.valor;
    else pendente += item.valor;
  });
  const total = recebido+pendente+atrasado;
  // 4.5 — total próprio de Comissões RT no período, separado dos honorários.
  // Usa todas as entradas do período, mesmo quando o filtro de tipo está em Honorário.
  const totalComissoes = filtrarPorPeriodo(todas, 'data').filter(i => i.tipo==='comissao').reduce((s, i) => s + i.valor, 0);

  document.getElementById('financeiroResumo').innerHTML = `
    <div class="card"><p class="label">Total no período</p><p style="font-size:18px;font-weight:600;">${fmtMoeda(total)}</p></div>
    <div class="card"><p class="label">Recebido</p><p style="font-size:18px;font-weight:600;color:${CORES.pago};">${fmtMoeda(recebido)}</p></div>
    <div class="card"><p class="label">Pendente</p><p style="font-size:18px;font-weight:600;color:${CORES.pendente};">${fmtMoeda(pendente)}</p></div>
    <div class="card"><p class="label">Atrasado</p><p style="font-size:18px;font-weight:600;color:${CORES.atrasado};">${fmtMoeda(atrasado)}</p></div>
    <div class="card"><p class="label">Comissões RT</p><p style="font-size:18px;font-weight:600;">${fmtMoeda(totalComissoes)}</p></div>`;

  const meses = new Map();
  listaBase.forEach(item => {
    if(!item.data) return;
    const d = new Date(item.data+'T00:00:00');
    const chave = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
    const label = d.toLocaleDateString('pt-BR',{month:'short',year:'2-digit'});
    const atual = meses.get(chave) || { mes: label, pago:0, pendente:0, atrasado:0 };
    atual[item.status] += item.valor;
    meses.set(chave, atual);
  });
  const dadosMensais = Array.from(meses.entries()).sort(([a],[b]) => a.localeCompare(b)).map(([,v]) => v);

  if(charts.mes) charts.mes.destroy();
  charts.mes = new Chart(document.getElementById('chartMes'), {
    type:'bar',
    data:{ labels: dadosMensais.map(d=>d.mes),
      datasets:[
        {label:'Recebido', data:dadosMensais.map(d=>d.pago), backgroundColor:CORES.pago},
        {label:'Pendente', data:dadosMensais.map(d=>d.pendente), backgroundColor:CORES.pendente},
        {label:'Atrasado', data:dadosMensais.map(d=>d.atrasado), backgroundColor:CORES.atrasado},
      ]},
    options:{responsive:true, plugins:{legend:{labels:{font:{size:11}}}}, scales:{x:{stacked:true,grid:{display:false}},y:{stacked:true,grid:{color:'#EFEAE1'}}}}
  });

  if(charts.status) charts.status.destroy();
  charts.status = new Chart(document.getElementById('chartStatus'), {
    type:'doughnut',
    data:{ labels:['Recebido','Pendente','Atrasado'], datasets:[{ data:[recebido,pendente,atrasado], backgroundColor:[CORES.pago,CORES.pendente,CORES.atrasado] }]},
    options:{plugins:{legend:{position:'bottom',labels:{font:{size:11}}}}}
  });

  document.getElementById('tabelaEntradas').innerHTML = lista.length===0
    ? '<tr><td colspan="6" class="muted">Nenhuma entrada lançada ainda.</td></tr>'
    : lista.map(item => {
      const tipoLabel = item.tipo==='honorario' ? 'Honorário' : 'Comissão RT';
      let acao;
      if(item.status==='pago'){
        acao = item.tipo==='honorario'
          ? `<span class="pill" style="color:${CORES.pago};border-color:${CORES.pago};">Pago</span> <button class="edit-link" onclick="imprimirRecibo('${item.id}')">recibo</button>`
          : `<span class="pill" style="color:${CORES.pago};border-color:${CORES.pago};">Recebido</span>`;
      } else {
        const marcarFn = item.tipo==='honorario' ? `marcarParcelaPaga('${item.id}')` : `marcarComissaoRecebida('${item.id}')`;
        const marcarLabel = item.tipo==='honorario' ? 'pago' : 'recebida';
        acao = `<button class="pill" style="color:${CORES[item.status]};border-color:${CORES[item.status]};" onclick="${marcarFn}">${item.status==='atrasado'?'Atrasado':'Pendente'} · marcar ${marcarLabel}</button>`;
      }
      const removerFn = item.tipo==='honorario' ? `excluirParcelaGlobal('${item.id}')` : `excluirComissaoRT('${item.id}')`;
      return `<tr>
        <td><p style="margin:0;">${esc(item.descricao)}</p><p style="margin:2px 0 0;font-size:12px;color:var(--graphite);">${esc(item.projetoNome)}</p></td>
        <td style="font-size:12.5px;">${tipoLabel}</td>
        <td>${item.data ? fmtDataBR(item.data) : '—'}</td>
        <td>${fmtMoeda(item.valor)}</td>
        <td>${acao}</td>
        <td><button class="remove-link" onclick="${removerFn}">remover</button></td>
      </tr>`;
    }).join('');
}

async function criarParcelaGlobal(e){
  e.preventDefault();
  const projetoId = document.getElementById('fgProjeto').value;
  const valor = document.getElementById('fgValor').value;
  const vencimento = document.getElementById('fgVencimento').value;
  if(!projetoId || !valor || !vencimento) return;
  const resultado = await sb.from('financeiro_parcelas').insert({
    projeto_id: projetoId,
    descricao: document.getElementById('fgDescricao').value.trim() || null,
    valor: parseValorBR(valor),
    vencimento,
    forma_pagamento: document.getElementById('fgForma').value.trim() || null,
  });
  if(checarErro(resultado, 'lançar parcela')) return;
  e.target.reset();
  toggleForm('formNovaParcela', false);
  loadEntradas();
}
async function marcarParcelaPaga(id){
  const resultado = await sb.from('financeiro_parcelas').update({ status:'pago', data_pagamento: dataLocalISO() }).eq('id', id);
  if(checarErro(resultado, 'marcar parcela como paga')) return;
  loadEntradas();
}
async function excluirParcelaGlobal(id){
  await excluirComConfirmacao('financeiro_parcelas', id, 'essa parcela', () => loadEntradas());
}

/* ================= FORNECEDORES ================= */
let filtroFornecedorTexto = '', filtroFornecedorCategoria = '';
async function loadFornecedores(){
  const [{ data: fornecedores }, { data: orcamentos }] = await Promise.all([
    sb.from('fornecedores').select('id,nome,categoria,contato,telefone,email,avaliacao,avaliacao_obs').order('nome'),
    sb.from('orcamentos').select('fornecedor_id,projeto_id,criado_em').not('fornecedor_id','is',null),
  ]);
  window._fornecedores = fornecedores || [];
  // uso: quantos projetos distintos e último uso, pelos orçamentos
  const uso = {};
  (orcamentos||[]).forEach(o => {
    const u = uso[o.fornecedor_id] || { projetos: new Set(), ultimo: null };
    if(o.projeto_id) u.projetos.add(o.projeto_id);
    if(o.criado_em && (!u.ultimo || o.criado_em > u.ultimo)) u.ultimo = o.criado_em;
    uso[o.fornecedor_id] = u;
  });
  window._fornecedores.forEach(f => {
    const u = uso[f.id];
    f._usoProjetos = u ? u.projetos.size : 0;
    f._ultimoUso = u && u.ultimo ? u.ultimo.slice(0,10) : null;
  });
  const selCat = document.getElementById('fnFiltroCategoria');
  if(selCat){
    const cats = [...new Set(window._fornecedores.map(f => f.categoria).filter(Boolean))].sort();
    selCat.innerHTML = '<option value="">Todas as categorias</option>' + cats.map(c => `<option value="${esc(c)}" ${filtroFornecedorCategoria===c?'selected':''}>${esc(c)}</option>`).join('');
  }
  renderEstrelasPicker('fnEstrelas', 'fnAvaliacao', 0);
  renderFornecedores();
}
function filtrarFornecedores(){
  filtroFornecedorTexto = (document.getElementById('fnBusca').value || '').toLowerCase();
  filtroFornecedorCategoria = document.getElementById('fnFiltroCategoria').value || '';
  renderFornecedores();
}
function renderFornecedores(){
  const cont = document.getElementById('gridFornecedores');
  if(!cont) return;
  const lista = (window._fornecedores||[]).filter(f =>
    (!filtroFornecedorCategoria || f.categoria === filtroFornecedorCategoria) &&
    (!filtroFornecedorTexto || [f.nome, f.categoria, f.contato].filter(Boolean).join(' ').toLowerCase().includes(filtroFornecedorTexto)));
  cont.innerHTML = lista.length===0
    ? '<p class="muted">Nenhum fornecedor encontrado.</p>'
    : lista.map(f => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <p style="font-weight:600;margin:0 0 2px;font-size:14px;">${esc(f.nome)}</p>
          <span style="display:flex;gap:10px;"><button class="edit-link" onclick="abrirEdicaoFornecedor('${f.id}')">editar</button><button class="remove-link" onclick="excluirFornecedor('${f.id}')">remover</button></span>
        </div>
        ${f.categoria ? `<p class="label" style="color:var(--terracotta);margin-bottom:8px;">${esc(f.categoria)}</p>` : ''}
        ${f.contato ? `<p style="font-size:13px;color:var(--graphite);margin:2px 0;">${esc(f.contato)}</p>` : ''}
        ${f.telefone ? `<p style="font-size:13px;color:var(--graphite);margin:2px 0;">${formatarTelefoneBR(f.telefone)}</p>` : ''}
        ${f.email ? `<p style="font-size:13px;color:var(--graphite);margin:2px 0;">${esc(f.email)}</p>` : ''}
        ${f._usoProjetos ? `<p style="font-size:12px;color:var(--graphite);margin:6px 0 0;">Usado em ${f._usoProjetos} ${f._usoProjetos===1?'projeto':'projetos'}${f._ultimoUso ? ` · último uso ${fmtDataBR(f._ultimoUso)}` : ''}</p>` : ''}
        <div class="estrelas-picker" style="margin-top:8px;margin-bottom:0;">
          ${[1,2,3,4,5].map(n => `<button type="button" class="estrela-btn ${n<=(f.avaliacao||0)?'ativa':''}" onclick="avaliarFornecedor('${f.id}',${n})">★</button>`).join('')}
        </div>
        ${f.avaliacao_obs ? `<p style="font-size:12.5px;color:var(--graphite);margin:6px 0 0;">Obs.: ${esc(f.avaliacao_obs)}</p>` : ''}
      </div>`).join('');
}

/* Monta um seletor de estrelas clicável (usado no formulário de novo fornecedor) */
function renderEstrelasPicker(idContainer, idInputOculto, valorAtual){
  const cont = document.getElementById(idContainer);
  if(!cont) return;
  cont.innerHTML = [1,2,3,4,5].map(n => `<button type="button" class="estrela-btn ${n<=valorAtual?'ativa':''}" onclick="selecionarEstrela('${idContainer}','${idInputOculto}',${n})">★</button>`).join('');
  document.getElementById(idInputOculto).value = valorAtual || '';
}
function selecionarEstrela(idContainer, idInputOculto, valor){
  const atual = Number(document.getElementById(idInputOculto).value || 0);
  const novoValor = atual===valor ? 0 : valor; // clicar na mesma estrela de novo zera
  renderEstrelasPicker(idContainer, idInputOculto, novoValor);
}
async function avaliarFornecedor(id, valor){
  const fornecedor = (window._fornecedores||[]).find(f => f.id===id);
  const novoValor = fornecedor && fornecedor.avaliacao===valor ? null : valor;
  if(!confirm(`Avaliar ${fornecedor ? fornecedor.nome : 'este fornecedor'} com ${novoValor || 0} estrela(s)?`)) return;
  const r = await sb.from('fornecedores').update({ avaliacao: novoValor }).eq('id', id);
  if(checarErro(r, 'salvar avaliação')) return;
  loadFornecedores();
}
let _fornecedorEditandoId = null;
function abrirEdicaoFornecedor(id){
  const f = (window._fornecedores||[]).find(x => x.id===id);
  if(!f) return;
  _fornecedorEditandoId = id;
  document.getElementById('fnNome').value = f.nome || '';
  document.getElementById('fnCategoria').value = f.categoria || '';
  document.getElementById('fnContato').value = f.contato || '';
  document.getElementById('fnTelefone').value = f.telefone ? formatarTelefoneBR(f.telefone) : '';
  document.getElementById('fnEmail').value = f.email || '';
  document.getElementById('fnObs').value = f.avaliacao_obs || '';
  renderEstrelasPicker('fnEstrelas', 'fnAvaliacao', f.avaliacao || 0);
  toggleForm('formFornecedor', true);
  document.getElementById('formFornecedor').scrollIntoView({ behavior:'smooth', block:'center' });
}

async function criarFornecedor(e){
  e.preventDefault();
  const nome = document.getElementById('fnNome').value.trim();
  if(!nome) return;
  const avaliacao = document.getElementById('fnAvaliacao').value;
  const dados = {
    nome,
    categoria: document.getElementById('fnCategoria').value.trim() || null,
    contato: document.getElementById('fnContato').value.trim() || null,
    telefone: formatarTelefoneBR(document.getElementById('fnTelefone').value) || null,
    email: document.getElementById('fnEmail').value.trim() || null,
    avaliacao: avaliacao ? Number(avaliacao) : null,
  };
  const obs = document.getElementById('fnObs').value.trim() || null;
  let resultado;
  if(_fornecedorEditandoId){
    resultado = await sb.from('fornecedores').update({ ...dados, avaliacao_obs: obs }).eq('id', _fornecedorEditandoId);
    if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)) resultado = await sb.from('fornecedores').update(dados).eq('id', _fornecedorEditandoId);
    _fornecedorEditandoId = null;
  } else {
    resultado = await sb.from('fornecedores').insert({ ...dados, avaliacao_obs: obs });
    if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)) resultado = await sb.from('fornecedores').insert(dados);
  }
  if(checarErro(resultado, 'salvar fornecedor')) return;
  e.target.reset();
  renderEstrelasPicker('fnEstrelas', 'fnAvaliacao', 0);
  toggleForm('formFornecedor', false);
  loadFornecedores();
}
async function excluirFornecedor(id){
  await excluirComConfirmacao('fornecedores', id, 'esse fornecedor', () => loadFornecedores());
}

/* ================= REUNIÕES — atas gerais =================
   Reutiliza a mesma tabela das atas por projeto (`atas_reuniao`):
   ata geral é a que tem projeto_id vazio; ata de projeto continua
   aparecendo aqui também, com o nome do projeto. Título e tipo são
   colunas novas (SQL atas-reunioes.sql); sem rodar o SQL, a tela
   continua abrindo e o resto salva sem esses dois campos. */
const TIPOS_ATA = { engenheiro:'Engenheiro', cliente:'Cliente', fornecedor:'Fornecedor', equipe:'Equipe', outro:'Outro' };
let filtroAtaTexto = '', filtroAtaTipo = '';
let _reuniaoEditandoId = null;
let _tabelaAtasExiste = true;

function tabelaAtasAusente(err){
  if(!err) return false;
  return err.code === 'PGRST205' || /relation .* does not exist|Could not find the table/i.test(err.message || '');
}

async function loadReunioes(){
  const [{ data: atas, error: erroAtas }, { data: projetos }] = await Promise.all([
    sb.from('atas_reuniao').select('*').order('data', { ascending: false }),
    sb.from('projetos').select('id,nome').order('nome'),
  ]);
  if(erroAtas && tabelaAtasAusente(erroAtas)){
    _tabelaAtasExiste = false;
    window._atasReuniao = [];
    document.getElementById('rgAvisoSql')?.classList.remove('hidden');
  } else {
    _tabelaAtasExiste = true;
    document.getElementById('rgAvisoSql')?.classList.add('hidden');
    if(checarErro({ error: erroAtas }, 'carregar atas')){ window._atasReuniao = []; }
    else window._atasReuniao = atas || [];
  }
  const mapaProj = new Map((projetos||[]).map(p => [p.id, p.nome]));
  window._atasReuniao.forEach(a => { a._projetoNome = a.projeto_id ? (mapaProj.get(a.projeto_id) || '') : ''; });
  const selProj = document.getElementById('rgProjeto');
  if(selProj){
    const atual = selProj.value;
    selProj.innerHTML = '<option value="">Sem projeto vinculado</option>' +
      (projetos||[]).map(p => `<option value="${p.id}" ${p.id===atual?'selected':''}>${esc(p.nome)}</option>`).join('');
  }
  const campoData = document.getElementById('rgData');
  if(campoData && !campoData.value && !_reuniaoEditandoId) campoData.value = dataLocalISO();
  renderReunioes();
}
function filtrarReunioes(){
  filtroAtaTexto = (document.getElementById('rgBusca').value || '').toLowerCase();
  filtroAtaTipo = document.getElementById('rgFiltroTipo').value || '';
  renderReunioes();
}
function quebras(s){ return esc(s || '').replace(/\n/g, '<br>'); }
function renderReunioes(){
  const cont = document.getElementById('listaReunioes');
  if(!cont) return;
  const lista = (window._atasReuniao||[]).filter(a =>
    (!filtroAtaTipo || a.tipo === filtroAtaTipo) &&
    (!filtroAtaTexto || [a.titulo, a.participantes, a.decisoes, a._projetoNome].filter(Boolean).join(' ').toLowerCase().includes(filtroAtaTexto)));
  if(lista.length===0){
    cont.innerHTML = (window._atasReuniao||[]).length===0
      ? '<p class="muted">Nenhuma ata ainda — registre a primeira reunião.</p>'
      : '<p class="muted">Nenhuma ata encontrada.</p>';
    return;
  }
  cont.innerHTML = lista.map(a => {
    const pendencias = (a.pendencias||'').split('\n').map(s => s.trim()).filter(Boolean);
    return `
      <div class="card" style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <p style="font-weight:600;margin:0 0 2px;font-size:14px;">${esc(a.titulo || ('Reunião · ' + fmtDataBR(a.data)))}</p>
          <span style="display:flex;gap:10px;flex-shrink:0;"><button class="edit-link" onclick="abrirEdicaoReuniao('${a.id}')">editar</button><button class="remove-link" onclick="excluirReuniao('${a.id}')">remover</button></span>
        </div>
        <p style="font-size:12px;color:var(--graphite);margin:2px 0 0;">${fmtDataBR(a.data)}${a.tipo && TIPOS_ATA[a.tipo] ? ' · ' + TIPOS_ATA[a.tipo] : ''}${a._projetoNome ? ' · ' + esc(a._projetoNome) : ''}</p>
        ${a.participantes ? `<p style="font-size:13px;color:var(--graphite);margin:8px 0 0;">${quebras(a.participantes)}</p>` : ''}
        ${a.decisoes ? `<p style="font-size:13px;margin:8px 0 0;">${quebras(a.decisoes)}</p>` : ''}
        ${pendencias.length ? `<p class="label" style="margin:10px 0 4px;">Pendências</p><ul style="margin:0;padding-left:18px;font-size:13px;">${pendencias.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
        ${a.responsaveis ? `<p style="font-size:12.5px;color:var(--graphite);margin:6px 0 0;">Responsáveis: ${esc(a.responsaveis)}</p>` : ''}
      </div>`;
  }).join('');
}
function abrirEdicaoReuniao(id){
  const a = (window._atasReuniao||[]).find(x => x.id===id);
  if(!a) return;
  _reuniaoEditandoId = id;
  document.getElementById('rgData').value = a.data || '';
  document.getElementById('rgTipo').value = a.tipo || 'outro';
  document.getElementById('rgTitulo').value = a.titulo || '';
  document.getElementById('rgProjeto').value = a.projeto_id || '';
  document.getElementById('rgParticipantes').value = a.participantes || '';
  document.getElementById('rgDecidido').value = a.decisoes || '';
  document.getElementById('rgPendencias').value = a.pendencias || '';
  document.getElementById('rgResponsaveis').value = a.responsaveis || '';
  toggleForm('formReuniao', true);
  document.getElementById('formReuniao').scrollIntoView({ behavior:'smooth', block:'center' });
}
function cancelarReuniao(){
  _reuniaoEditandoId = null;
  document.getElementById('formReuniao').reset();
  document.getElementById('rgData').value = dataLocalISO();
  toggleForm('formReuniao', false);
}
async function salvarReuniao(e){
  e.preventDefault();
  if(!_tabelaAtasExiste){
    alert('Falta rodar o SQL atas-reunioes.sql 1 vez no Supabase antes de salvar a primeira ata.');
    return;
  }
  const base = {
    data: document.getElementById('rgData').value,
    participantes: document.getElementById('rgParticipantes').value.trim() || null,
    decisoes: document.getElementById('rgDecidido').value.trim() || null,
    pendencias: document.getElementById('rgPendencias').value.trim() || null,
    responsaveis: document.getElementById('rgResponsaveis').value.trim() || null,
    projeto_id: document.getElementById('rgProjeto').value || null,
  };
  const extras = {
    titulo: document.getElementById('rgTitulo').value.trim(),
    tipo: document.getElementById('rgTipo').value,
  };
  let resultado;
  if(_reuniaoEditandoId){
    resultado = await sb.from('atas_reuniao').update({ ...base, ...extras }).eq('id', _reuniaoEditandoId);
    if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)) resultado = await sb.from('atas_reuniao').update(base).eq('id', _reuniaoEditandoId);
    _reuniaoEditandoId = null;
  } else {
    resultado = await sb.from('atas_reuniao').insert({ ...base, ...extras });
    if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)) resultado = await sb.from('atas_reuniao').insert(base);
  }
  if(checarErro(resultado, 'salvar ata')) return;
  cancelarReuniao();
  loadReunioes();
}
async function excluirReuniao(id){
  await excluirComConfirmacao('atas_reuniao', id, 'essa ata', () => loadReunioes());
}

/* ================= ORÇAMENTOS ================= */
const STATUS_ORC_LABEL = { aberto:'Em análise', aprovado:'Aprovado', recusado:'Recusado' };
const STATUS_ORC_COR = { aberto:'#9C6B4F', aprovado:'#5C6E5A', recusado:'#8B3A2B' };

async function loadOrcamentos(){
  document.getElementById('ocProjeto').dataset.opcional = 'false';
  document.getElementById('ocFornecedor').dataset.opcional = 'true';
  await preencherSelectProjetos('ocProjeto');
  const { data: fornecedores } = await sb.from('fornecedores').select('id,nome').order('nome');
  document.getElementById('ocFornecedor').innerHTML = '<option value="">Sem fornecedor vinculado</option>' + (fornecedores||[]).map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('');

  const { data: orcamentos } = await sb
    .from('orcamentos')
    .select('id,descricao,valor,status,projeto_id,fornecedor_id,projetos(nome),fornecedores(nome)')
    .order('criado_em', { ascending:false });
  window._orcamentos = orcamentos || [];

  let aberto=0, aprovado=0;
  window._orcamentos.forEach(o => { if(o.status==='aberto') aberto+=Number(o.valor); if(o.status==='aprovado') aprovado+=Number(o.valor); });
  document.getElementById('orcamentosResumo').innerHTML = `
    <div class="card"><p class="label">Em análise</p><p style="font-size:18px;font-weight:600;color:${STATUS_ORC_COR.aberto};">${fmtMoeda(aberto)}</p></div>
    <div class="card"><p class="label">Aprovado</p><p style="font-size:18px;font-weight:600;color:${STATUS_ORC_COR.aprovado};">${fmtMoeda(aprovado)}</p></div>`;

  document.getElementById('tabelaOrcamentos').innerHTML = window._orcamentos.length===0
    ? '<tr><td colspan="4" class="muted">Nenhum orçamento lançado ainda.</td></tr>'
    : window._orcamentos.map(o => `
      <tr>
        <td><p style="margin:0;">${esc(o.descricao||'Orçamento')}</p><p style="margin:2px 0 0;font-size:12px;color:var(--graphite);">${esc(o.projetos?.nome||'')}${o.fornecedores?.nome?` · ${esc(o.fornecedores.nome)}`:''}</p></td>
        <td>${fmtMoeda(o.valor)}</td>
        <td><select class="pill" style="color:${STATUS_ORC_COR[o.status]};border-color:${STATUS_ORC_COR[o.status]};" onchange="atualizarStatusOrcamento('${o.id}', this.value)">
          ${Object.entries(STATUS_ORC_LABEL).map(([v,l]) => `<option value="${v}" ${v===o.status?'selected':''}>${l}</option>`).join('')}
        </select></td>
        <td><button class="remove-link" onclick="excluirOrcamento('${o.id}')">remover</button></td>
      </tr>`).join('');
}
async function criarOrcamento(e){
  e.preventDefault();
  const projetoId = document.getElementById('ocProjeto').value;
  const valor = document.getElementById('ocValor').value;
  if(!projetoId || !valor) return;
  await sb.from('orcamentos').insert({
    projeto_id: projetoId,
    fornecedor_id: document.getElementById('ocFornecedor').value || null,
    descricao: document.getElementById('ocDescricao').value.trim() || null,
    valor: parseValorBR(valor),
  });
  e.target.reset();
  toggleForm('formOrcamento', false);
  loadOrcamentos();
}
async function atualizarStatusOrcamento(id, status){ const r = await sb.from('orcamentos').update({ status }).eq('id', id);
  if(checarErro(r, 'atualizar status do orçamento')) return; loadOrcamentos(); }
async function excluirOrcamento(id){
  await excluirComConfirmacao('orcamentos', id, 'esse orçamento', () => loadOrcamentos());
}

/* ================= EQUIPE ================= */
function fmtHoras(segundos){
  const h = Math.floor(segundos/3600);
  const m = Math.round((segundos%3600)/60);
  return `${h}h${String(m).padStart(2,'0')}`;
}

async function loadEquipe(){
  // 4.7 — produtividade resumida como SAMI, sem monitorar por pessoa.
  // A tabela da equipe mostra só quem faz parte do escritório; o tempo
  // e as tarefas concluídas aparecem somados como SAMI.
  const [{ data: equipe }, { data: produtividade }] = await Promise.all([
    sb.from('equipe').select('id,nome,funcao,ativo').order('nome'),
    sb.from('v_produtividade_equipe').select('equipe_id,nome,tarefas_com_registro,tempo_total_segundos,tarefas_concluidas'),
  ]);
  const totalSegSami = (produtividade||[]).reduce((s, p) => s + (p.tempo_total_segundos || 0), 0);
  const totalConcluidasSami = (produtividade||[]).reduce((s, p) => s + (p.tarefas_concluidas || 0), 0);
  const resumo = document.getElementById('resumoSamiEquipe');
  if(resumo) resumo.innerHTML = `<b>SAMI</b> · ${fmtHoras(totalSegSami)} registrados · ${totalConcluidasSami} tarefas concluídas`;

  document.getElementById('tabelaEquipe').innerHTML = (equipe||[]).length===0
    ? '<tr><td colspan="3" class="muted">Nenhuma pessoa cadastrada ainda.</td></tr>'
    : equipe.map(m => {
      return `<tr>
        <td><p style="margin:0;">${esc(m.nome)}</p>${m.funcao?`<p style="margin:2px 0 0;font-size:12px;color:var(--graphite);">${esc(m.funcao)}</p>`:''}</td>
        <td><button class="pill" style="color:${m.ativo?'var(--sage)':'var(--graphite)'};border-color:${m.ativo?'var(--sage)':'var(--line)'};" onclick="alternarAtivoMembro('${m.id}', ${m.ativo})">${m.ativo?'Ativo':'Inativo'}</button></td>
        <td><button class="remove-link" onclick="excluirMembro('${m.id}','${esc(m.nome).replace(/'/g,"\\'")}')">excluir</button></td>
      </tr>`;
    }).join('');

  await renderHorasPorProjeto();
}

const CORES_PESSOA = ['#AC7455','#5C6E5A','#9C6B4F','#3E4A3E','#8B3A2B','#7A5C8E','#4A7A8C'];

async function renderHorasPorProjeto(){
  // 4.7 — horas por projeto somadas como SAMI, sem separar por pessoa.
  const { data: horas } = await sb.from('v_horas_projeto_pessoa').select('projeto_id,projeto_nome,equipe_id,equipe_nome,horas');
  const porProjeto = new Map();
  (horas||[]).forEach(r => porProjeto.set(r.projeto_nome, (porProjeto.get(r.projeto_nome)||0) + Number(r.horas||0)));
  const registros = [...porProjeto.entries()].map(([projeto_nome, horasTotais]) => ({ projeto_nome, horas: horasTotais })).sort((a,b) => b.horas - a.horas);

  document.getElementById('tabelaHorasProjeto').innerHTML = registros.length===0
    ? '<tr><td colspan="2" class="muted">Nenhum registro de cronômetro finalizado ainda.</td></tr>'
    : registros.map(r => `
      <tr><td>${esc(r.projeto_nome)}</td><td>${r.horas}h</td></tr>
    `).join('');

  if(charts.horasProjeto) charts.horasProjeto.destroy();
  charts.horasProjeto = new Chart(document.getElementById('chartHorasProjeto'), {
    type: 'bar',
    data: { labels: registros.map(r => r.projeto_nome), datasets: [{ label: 'SAMI', data: registros.map(r => r.horas), backgroundColor: '#AC7455' }] },
    options: {
      indexAxis: 'y',
      plugins: { legend: { display: false } },
      scales: { x: { grid:{ color:'#EFEAE1' } }, y: { grid:{ display:false } } }
    }
  });
}
async function criarMembro(e){
  e.preventDefault();
  const nome = document.getElementById('eqNome').value.trim();
  if(!nome) return;
  const resultado = await sb.from('equipe').insert({
    nome,
    funcao: document.getElementById('eqFuncao').value.trim() || null,
    data_nascimento: document.getElementById('eqNascimento').value || null,
    custo_hora: document.getElementById('eqCustoHora').value.trim() ? parseValorBR(document.getElementById('eqCustoHora').value) : null,
  });
  if(checarErro(resultado, 'cadastrar pessoa')) return;
  e.target.reset();
  toggleForm('formEquipe', false);
  loadEquipe();
}
async function alternarAtivoMembro(id, ativo){ await sb.from('equipe').update({ ativo: !ativo }).eq('id', id); loadEquipe(); }
async function excluirMembro(id, nome){
  if(!confirm(`Excluir "${nome}" da equipe? Isso também apaga o histórico de cronômetro e as vinculações de tarefas dela — se quiser manter o histórico de horas trabalhadas, prefira marcar como "Inativo" em vez de excluir.`)) return;
  const resultado = await sb.from('equipe').delete().eq('id', id);
  if(checarErro(resultado, 'excluir pessoa')) return;
  loadEquipe();
}

/* ================= CLIENTES ================= */
async function loadClientes(){
  const { data: clientes } = await sb.from('clientes').select('id,nome_completo,telefones,email,obra_endereco').order('nome_completo');
  window._clientes = clientes || [];
  const cont = document.getElementById('gridClientes');
  cont.innerHTML = window._clientes.length===0
    ? '<p class="muted" style="padding:16px;">Nenhum cliente cadastrado ainda.</p>'
    : window._clientes.map(c => `
      <div class="quicklink-item" style="cursor:pointer;padding:14px 18px;" onclick="navigate('cliente-detalhe',{clienteId:'${c.id}'})">
        <div>
          <p style="margin:0;font-size:14px;font-weight:500;">${esc(c.nome_completo)}</p>
          <p style="margin:2px 0 0;font-size:12.5px;color:var(--graphite);">${[c.telefones, c.email].filter(Boolean).map(esc).join(' · ')}</p>
        </div>
        ${c.obra_endereco ? `<span class="badge line">${esc(c.obra_endereco)}</span>` : ''}
      </div>`).join('');
}

async function criarCliente(e){
  e.preventDefault();
  const nome = document.getElementById('clNome').value.trim();
  if(!nome) return;
  const v = id => document.getElementById(id).value.trim();
  const resultado = await sb.from('clientes').insert({
    nome_completo: nome,
    cpf: v('clCpf')||null, rg: v('clRg')||null,
    endereco_atual: v('clEndereco')||null,
    data_nascimento: document.getElementById('clNascimento').value || null,
    profissao: v('clProfissao')||null, estado_civil: v('clEstadoCivil')||null,
    telefones: formatarTelefoneBR(v('clTelefones'))||null, email: v('clEmail')||null,
    forma_pagamento: v('clPagamento')||null,
    conjuge_nome: v('clConjugeNome')||null,
    conjuge_data_nascimento: document.getElementById('clConjugeNascimento').value || null,
    conjuge_profissao: v('clConjugeProfissao')||null,
    conjuge_telefones: formatarTelefoneBR(v('clConjugeTelefones'))||null,
    conjuge_email: v('clConjugeEmail')||null,
    obra_endereco: v('clObraEndereco')||null,
    zelador_nome: v('clZeladorNome')||null, zelador_contato: v('clZeladorContato')||null,
    sindico_nome: v('clSindicoNome')||null, sindico_contato: v('clSindicoContato')||null,
  });
  if(checarErro(resultado, 'cadastrar cliente')) return;
  e.target.reset();
  toggleForm('formNovoCliente', false);
  loadClientes();
}

let clienteAtualId = null;
let dadosClienteAtual = null;

const CAMPOS_CLIENTE = [
  { id:'edNome', campo:'nome_completo', label:'Nome completo', obrigatorio:true },
  { id:'edCpf', campo:'cpf', label:'CPF' },
  { id:'edRg', campo:'rg', label:'RG' },
  { id:'edEndereco', campo:'endereco_atual', label:'Endereço atual' },
  { id:'edNascimento', campo:'data_nascimento', label:'Data de nascimento', tipo:'date' },
  { id:'edProfissao', campo:'profissao', label:'Profissão' },
  { id:'edEstadoCivil', campo:'estado_civil', label:'Estado civil' },
  { id:'edTelefones', campo:'telefones', label:'Telefones' },
  { id:'edEmail', campo:'email', label:'E-mail' },
  { id:'edPagamento', campo:'forma_pagamento', label:'Forma de pagamento' },
  { id:'edConjugeNome', campo:'conjuge_nome', label:'Nome do cônjuge', grupo:'Cônjuge' },
  { id:'edConjugeNascimento', campo:'conjuge_data_nascimento', label:'Data de nascimento', tipo:'date', grupo:'Cônjuge' },
  { id:'edConjugeProfissao', campo:'conjuge_profissao', label:'Profissão', grupo:'Cônjuge' },
  { id:'edConjugeTelefones', campo:'conjuge_telefones', label:'Telefones', grupo:'Cônjuge' },
  { id:'edConjugeEmail', campo:'conjuge_email', label:'E-mail', grupo:'Cônjuge' },
  { id:'edObraEndereco', campo:'obra_endereco', label:'Endereço da obra', grupo:'Informações da obra' },
  { id:'edZeladorNome', campo:'zelador_nome', label:'Nome do zelador', grupo:'Informações da obra' },
  { id:'edZeladorContato', campo:'zelador_contato', label:'Contato do zelador', grupo:'Informações da obra' },
  { id:'edSindicoNome', campo:'sindico_nome', label:'Nome do síndico', grupo:'Informações da obra' },
  { id:'edSindicoContato', campo:'sindico_contato', label:'Contato do síndico', grupo:'Informações da obra' },
];

async function loadClienteDetalhe(clienteId){
  clienteAtualId = clienteId;
  const [{ data: c }, { data: projetosVinculados }] = await Promise.all([
    sb.from('clientes').select('*').eq('id', clienteId).single(),
    sb.from('projetos').select('id,nome,status').eq('cliente_id', clienteId).order('criado_em',{ascending:false}),
  ]);
  if(!c){ navigate('clientes'); return; }
  dadosClienteAtual = c;
  document.getElementById('cdNome').textContent = c.nome_completo;
  document.getElementById('cdBotaoEditar').textContent = 'Editar';
  document.getElementById('cdBotaoEditar').setAttribute('onclick', 'ativarEdicaoCliente()');

  const linha = (label, valor) => valor ? `<tr><td style="color:var(--graphite);width:220px;">${label}</td><td>${esc(valor)}</td></tr>` : '';
  const listaProjetos = (projetosVinculados||[]).length === 0
    ? '<p class="muted" style="font-size:13px;">Nenhum projeto vinculado a este cliente ainda.</p>'
    : projetosVinculados.map(p => `
      <div class="quicklink-item" style="cursor:pointer;" onclick="navigate('projeto-detalhe',{projetoId:'${p.id}'})">
        <span>${esc(p.nome)}</span>
        <span class="badge line">${STATUS_PROJETO_LABEL[p.status]||p.status}</span>
      </div>`).join('');

  document.getElementById('cdConteudo').innerHTML = `
    <p class="label">Projetos vinculados</p>
    <div style="margin-bottom:20px;">${listaProjetos}</div>
    <table>
      ${linha('CPF', c.cpf)}${linha('RG', c.rg)}${linha('Endereço atual', c.endereco_atual)}
      ${linha('Data de nascimento', c.data_nascimento ? fmtDataBR(c.data_nascimento) : '')}
      ${linha('Profissão', c.profissao)}${linha('Estado civil', c.estado_civil)}
      ${linha('Telefones', c.telefones)}${linha('E-mail', c.email)}${linha('Forma de pagamento', c.forma_pagamento)}
    </table>
    ${c.conjuge_nome ? `<p class="label" style="margin-top:20px;">Cônjuge</p><table>
      ${linha('Nome', c.conjuge_nome)}${linha('Data de nascimento', c.conjuge_data_nascimento ? fmtDataBR(c.conjuge_data_nascimento) : '')}
      ${linha('Profissão', c.conjuge_profissao)}${linha('Telefones', c.conjuge_telefones)}${linha('E-mail', c.conjuge_email)}
    </table>` : ''}
    <p class="label" style="margin-top:20px;">Informações da obra</p>
    <table>
      ${linha('Endereço', c.obra_endereco)}${linha('Zelador', c.zelador_nome)}${linha('Contato do zelador', c.zelador_contato)}
      ${linha('Síndico', c.sindico_nome)}${linha('Contato do síndico', c.sindico_contato)}
    </table>`;
}

function ativarEdicaoCliente(){
  const c = dadosClienteAtual;
  if(!c) return;

  let grupoAtual = null;
  const camposHtml = CAMPOS_CLIENTE.map(f => {
    let html = '';
    if(f.grupo !== grupoAtual){
      grupoAtual = f.grupo;
      if(grupoAtual) html += `<p class="label" style="margin-top:18px;">${esc(grupoAtual)}</p>`;
    }
    const valor = c[f.campo] || '';
    html += `<label style="display:block;font-size:11px;color:var(--graphite);margin:8px 0 3px;">${esc(f.label)}</label>
      <input id="${f.id}" type="${f.tipo||'text'}" value="${esc(valor)}" ${f.obrigatorio?'required':''} style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" />`;
    return html;
  }).join('');

  document.getElementById('cdBotaoEditar').textContent = 'Cancelar';
  document.getElementById('cdBotaoEditar').setAttribute('onclick', `loadClienteDetalhe('${clienteAtualId}')`);

  document.getElementById('cdConteudo').innerHTML = `
    <form onsubmit="salvarEdicaoCliente(event)">
      ${camposHtml}
      <div class="form-actions" style="margin-top:20px;">
        <button type="submit" class="btn">Salvar alterações</button>
      </div>
    </form>`;
}

async function salvarEdicaoCliente(e){
  e.preventDefault();
  const atualizacao = {};
  CAMPOS_CLIENTE.forEach(f => {
    let valor = document.getElementById(f.id).value.trim();
    if(f.campo === 'telefones' || f.campo === 'conjuge_telefones') valor = formatarTelefoneBR(valor);
    atualizacao[f.campo] = valor || null;
  });
  const resultado = await sb.from('clientes').update(atualizacao).eq('id', clienteAtualId);
  if(checarErro(resultado, 'salvar cliente')) return;
  loadClienteDetalhe(clienteAtualId);
  loadClientes();
}

async function excluirClienteAtual(){
  if(!confirm('Excluir este cliente?')) return;
  const resultado = await sb.from('clientes').delete().eq('id', clienteAtualId);
  if(checarErro(resultado, 'excluir cliente')) return;
  navigate('clientes');
}

/* ================= CONTEÚDO (planner de redes sociais) =================
   Calendário do mês + quadro por etapa + janela para editar cada post.
   Tabelas: conteudo_posts (os posts) e redes_sociais_config (as redes/perfis, cada um com uma cor).
   Os campos formato, legenda, hashtags e link_arte vêm do SQL 46. */
let mesRefConteudo = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let visaoConteudo = 'cal';
try{ if(localStorage.getItem('sami_planner_visao') === 'quadro') visaoConteudo = 'quadro'; }catch(e){}
let redeFiltroConteudo = '';
let _plArrastando = null;
let _plEdit = null;

const STATUS_CONTEUDO = {
  ideia:     { n:'Ideia',       c:'#B9A88F', bg:'#F4EFE7' },
  producao:  { n:'Em produção', c:'#D09B3C', bg:'#FBF1DB' },
  agendado:  { n:'Agendado',    c:'#6B8068', bg:'#E8EEE6' },
  publicado: { n:'Publicado',   c:'#3B342D', bg:'#ECE8E2' },
};
const ORDEM_STATUS_CONTEUDO = ['ideia','producao','agendado','publicado'];
const DIAS_SEMANA_CURTO = ['DOM','SEG','TER','QUA','QUI','SEX','SÁB'];

const svgFormato = (inner) => `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const FORMATOS_CONTEUDO = {
  carrossel: { n:'Carrossel', ico: svgFormato('<rect x="5" y="3" width="9" height="10" rx="1.6"/><path d="M2.5 5.5v5"/>') },
  reels:     { n:'Reels',     ico: svgFormato('<rect x="2.5" y="2.5" width="11" height="11" rx="3"/><path d="M6.8 5.9v4.2l3.4-2.1z" fill="currentColor"/>') },
  dump:      { n:'Dump',      ico: svgFormato('<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>') },
  moodboard: { n:'Moodboard', ico: svgFormato('<rect x="2.5" y="2.5" width="6" height="7" rx="1"/><rect x="10" y="2.5" width="3.5" height="4" rx="1"/><rect x="10" y="8" width="3.5" height="5.5" rx="1"/><rect x="2.5" y="11" width="6" height="2.5" rx="1"/>') },
  pov:       { n:'POV',       ico: svgFormato('<path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z"/><circle cx="8" cy="8" r="1.7"/>') },
  stories:   { n:'Stories',   ico: svgFormato('<circle cx="8" cy="8" r="5.5" stroke-dasharray="2.4 1.8"/>') },
  foto:      { n:'Foto',      ico: svgFormato('<rect x="2.5" y="3" width="11" height="10" rx="1.8"/><circle cx="6" cy="7" r="1.1"/><path d="M3 12l3.4-3 2.6 2.2 1.6-1.4L13 12"/>') },
  outro:     { n:'Outro',     ico: svgFormato('<circle cx="4" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12" cy="8" r="1"/>') },
};

async function loadConteudo(){
  const [{ data: redes }, { data: posts }, { data: projetos }] = await Promise.all([
    sb.from('redes_sociais_config').select('id,nome,cor').order('nome'),
    sb.from('conteudo_posts').select('*, redes_sociais_config(nome,cor)').order('data', { ascending: true }),
    sb.from('projetos').select('id,nome').order('nome'),
  ]);
  window._redesSociais = redes || [];
  window._conteudoPosts = posts || [];
  const mapaProj = new Map((projetos||[]).map(p => [p.id, p.nome]));
  window._conteudoPosts.forEach(p => { p._projetoNome = p.projeto_id ? (mapaProj.get(p.projeto_id) || '') : ''; });
  window._projetosConteudo = projetos || [];

  // lista de redes da aba Referências
  const idRede = document.getElementById('idRede');
  if(idRede) idRede.innerHTML = '<option value="">Sem rede vinculada</option>' +
    window._redesSociais.map(r => `<option value="${r.id}">${esc(r.nome)}</option>`).join('');

  if(redeFiltroConteudo && !window._redesSociais.some(r => r.id === redeFiltroConteudo)) redeFiltroConteudo = '';
  renderPlanner();
  loadIdeias();
}

async function garantirRedesConteudo(){
  if(window._redesSociais && window._conteudoPosts) return;
  const [{ data: redes }, { data: posts }] = await Promise.all([
    sb.from('redes_sociais_config').select('id,nome,cor').order('nome'),
    sb.from('conteudo_posts').select('*, redes_sociais_config(nome,cor)').order('data', { ascending: true }),
  ]);
  window._redesSociais = redes || [];
  window._conteudoPosts = posts || [];
}

/* ---------- Tela ---------- */
function postsFiltradosConteudo(){
  return (window._conteudoPosts || []).filter(p => !redeFiltroConteudo || p.rede_id === redeFiltroConteudo);
}
function mesIsoConteudo(){
  return `${mesRefConteudo.getFullYear()}-${String(mesRefConteudo.getMonth()+1).padStart(2,'0')}`;
}
function semanasDoMesConteudo(){
  const ano = mesRefConteudo.getFullYear(), mes = mesRefConteudo.getMonth();
  const deslocamento = (new Date(ano, mes, 1).getDay() + 6) % 7;      // semana começa na segunda
  const totalDias = new Date(ano, mes + 1, 0).getDate();
  const semanas = [];
  for(let w = 0; w < Math.ceil((deslocamento + totalDias) / 7); w++){
    const dias = [];
    for(let k = 0; k < 7; k++) dias.push(new Date(ano, mes, 1 - deslocamento + w*7 + k));
    semanas.push(dias);
  }
  return semanas;
}

function pillFormatoConteudo(p, classe){
  const f = p.formato && FORMATOS_CONTEUDO[p.formato];
  return f ? `<span class="${classe}">${f.ico}${f.n}</span>` : '';
}

function chipPostConteudo(p, mostrarRede){
  const st = STATUS_CONTEUDO[p.status] || STATUS_CONTEUDO.ideia;
  const atrasado = p.status !== 'publicado' && String(p.data) < dataLocalISO();
  const rede = p.redes_sociais_config;
  const dir = (p.status === 'publicado' ? '<span class="pl-ok">✓</span>' : '') +
    (mostrarRede && rede ? `<i class="pl-rd" style="background:${esc(rede.cor)}" title="${esc(rede.nome)}"></i>` : '');
  const fmt = pillFormatoConteudo(p, 'pl-fmt');
  return `<div class="pl-post" draggable="true" style="--st:${st.c};--stbg:${st.bg}"
      ondragstart="plArrastar(event,'${p.id}')" ondragend="plFimArraste(event)"
      onclick="event.stopPropagation();abrirPostConteudo('${p.id}')" title="${esc(p.titulo)} · ${st.n}">
    ${(fmt || dir) ? `<div class="pl-ptop">${fmt || '<span></span>'}<span class="pl-pr">${dir}</span></div>` : ''}
    <div class="pl-ptit">${esc(p.titulo)}</div>
    ${atrasado ? '<div style="color:#8B3A2B;font-size:11px;font-weight:600;margin-top:2px;">Atrasado</div>' : ''}
    ${p._projetoNome ? `<div style="font-size:11px;color:var(--graphite);margin-top:2px;">${esc(p._projetoNome)}</div>` : ''}
  </div>`;
}

function cartaoQuadroConteudo(p){
  const d = new Date(p.data + 'T00:00:00');
  const rede = p.redes_sociais_config;
  const atrasado = p.status !== 'publicado' && String(p.data) < dataLocalISO();
  return `<div class="pl-card" draggable="true" ondragstart="plArrastar(event,'${p.id}')" ondragend="plFimArraste(event)" onclick="abrirPostConteudo('${p.id}')">
    <div class="pl-ctop"><span class="pl-data"><b>${DIAS_SEMANA_CURTO[d.getDay()]}</b> · ${p.data.slice(8,10)}/${p.data.slice(5,7)}</span>${pillFormatoConteudo(p, 'pl-pill')}</div>
    <div class="pl-ctit">${esc(p.titulo)}</div>
    ${atrasado ? '<div style="color:#8B3A2B;font-size:11.5px;font-weight:600;">Atrasado</div>' : ''}
    ${p._projetoNome ? `<div class="pl-meta">${esc(p._projetoNome)}</div>` : ''}
    ${rede ? `<div class="pl-meta"><span class="pl-dot" style="background:${esc(rede.cor)}"></span>${esc(rede.nome)}</div>` : ''}
  </div>`;
}

function renderPlanner(){
  const raiz = document.getElementById('plRaiz');
  if(!raiz) return;
  const redes = window._redesSociais || [];
  const mesIso = mesIsoConteudo();
  const doMes = postsFiltradosConteudo().filter(p => String(p.data).slice(0,7) === mesIso);
  const nomeMes = MESES[mesRefConteudo.getMonth()];
  const mostrarRede = redes.length > 1 && !redeFiltroConteudo;
  const hojeIso = dataLocalISO();

  const conta = (s) => doMes.filter(p => p.status === s).length;
  const total = doMes.length;
  const prontos = conta('agendado') + conta('publicado');
  const pct = total ? Math.round(prontos / total * 100) : 0;

  const resumo = `<div class="pl-resumo">
      <div class="pl-big">${total} ${total === 1 ? 'post' : 'posts'}<small>em ${nomeMes.toLowerCase()}</small></div>
      <div class="pl-barra">
        <div class="pl-trilho">${['publicado','agendado','producao','ideia'].map(s => conta(s) ? `<span style="flex:${conta(s)};background:${STATUS_CONTEUDO[s].c}"></span>` : '').join('')}</div>
        <div class="pl-leg">${ORDEM_STATUS_CONTEUDO.map(s => `<span><i style="background:${STATUS_CONTEUDO[s].c}"></i>${STATUS_CONTEUDO[s].n} <b>${conta(s)}</b></span>`).join('')}</div>
      </div>
      <div class="pl-big pl-big-dir">${pct}%<small>${prontos} de ${total} ${total === 1 ? 'pronto' : 'prontos'}</small></div>
    </div>`;

  const toolbar = `<div class="pl-toolbar">
      <div class="pl-mes">
        <button type="button" class="pl-nav" onclick="mudarMesConteudo(-1)" aria-label="Mês anterior">‹</button>
        <h2 class="display">${nomeMes} ${mesRefConteudo.getFullYear()}</h2>
        <button type="button" class="pl-nav" onclick="mudarMesConteudo(1)" aria-label="Próximo mês">›</button>
        <button type="button" class="pl-hoje" onclick="irParaHojeConteudo()">Hoje</button>
      </div>
      <div class="pl-sp"></div>
      <div class="pl-seg">
        <button type="button" class="${visaoConteudo === 'cal' ? 'on' : ''}" onclick="mudarVisaoConteudo('cal')"><span class="pl-so-desk">Calendário</span><span class="pl-so-mob">Lista</span></button>
        <button type="button" class="${visaoConteudo === 'quadro' ? 'on' : ''}" onclick="mudarVisaoConteudo('quadro')">Quadro</button>
      </div>
      <button type="button" class="btn" onclick="abrirPostConteudo(null)"><span class="pl-so-desk">+ Novo post</span><span class="pl-so-mob">+ Post</span></button>
    </div>
    <div class="pl-filtros">
      ${redes.length > 0 ? `<button type="button" class="pl-f ${redeFiltroConteudo === '' ? 'on' : ''}" onclick="filtrarRedeConteudo('')">Todas as redes</button>` : ''}
      ${redes.map(r => `<button type="button" class="pl-f ${redeFiltroConteudo === r.id ? 'on' : ''}" onclick="filtrarRedeConteudo('${r.id}')"><i style="background:${esc(r.cor)}"></i>${esc(r.nome)}</button>`).join('')}
      <button type="button" class="pl-f pl-f-add" onclick="abrirRedesConteudo()">${redes.length === 0 ? '+ cadastrar rede ou perfil' : '+ rede'}</button>
    </div>`;

  let corpo;
  if(visaoConteudo === 'quadro'){
    const col = (s) => {
      const ps = doMes.filter(p => p.status === s);
      return `<div class="pl-col" ondragover="plDragOver(event)" ondragleave="plDragLeave(event)" ondrop="plSoltarNaColuna(event,'${s}')">
        <div class="pl-colh"><i style="background:${STATUS_CONTEUDO[s].c}"></i><b>${STATUS_CONTEUDO[s].n}</b><span>${ps.length}</span></div>
        ${ps.length ? ps.map(cartaoQuadroConteudo).join('') : `<div class="pl-vazio">${s === 'publicado' ? 'Quando você marcar um post como publicado, o card vem para cá.' : 'Nenhum post nessa etapa.'}</div>`}
        <button type="button" class="pl-add" onclick="abrirPostConteudo(null,null,'${s}')">+ Adicionar post</button>
      </div>`;
    };
    corpo = `<div class="pl-quadro">${ORDEM_STATUS_CONTEUDO.map(col).join('')}</div>
      <p class="pl-dica">Arraste o card entre as colunas para mudar a etapa · clique no card para editar</p>`;
  } else {
    const semanas = semanasDoMesConteudo();
    const porDia = new Map();
    postsFiltradosConteudo().forEach(p => { const l = porDia.get(p.data) || []; l.push(p); porDia.set(p.data, l); });

    const grade = semanas.map(dias => `<div class="pl-sem">${dias.map((d, k) => {
      const iso = dataLocalISO(d);
      const fora = d.getMonth() !== mesRefConteudo.getMonth();
      const num = fora ? `${d.getDate()}/${String(d.getMonth()+1).padStart(2,'0')}` : (iso === hojeIso ? `<b>${d.getDate()}</b>` : d.getDate());
      return `<div class="pl-dia${fora ? ' fora' : ''}${k >= 5 ? ' fds' : ''}${iso === hojeIso ? ' hoje' : ''}" title="Criar post nesse dia"
          onclick="abrirPostConteudo(null,'${iso}')" ondragover="plDragOver(event)" ondragleave="plDragLeave(event)" ondrop="plSoltarNoDia(event,'${iso}')">
        <div class="pl-n">${num}</div>${(porDia.get(iso) || []).map(p => chipPostConteudo(p, mostrarRede)).join('')}</div>`;
    }).join('')}</div>`).join('');

    const lista = semanas.map(dias => {
      const linhas = dias.filter(d => d.getMonth() === mesRefConteudo.getMonth()).map(d => {
        const iso = dataLocalISO(d);
        const ps = porDia.get(iso) || [];
        if(ps.length === 0) return '';
        return `<div class="pl-linhad"><div class="pl-dnum${iso === hojeIso ? ' hoje' : ''}"><small>${DIAS_SEMANA_CURTO[d.getDay()]}</small><b>${String(d.getDate()).padStart(2,'0')}</b></div>
          <div>${ps.map(p => `${chipPostConteudo(p, mostrarRede)}<div class="pl-st"><i style="background:${(STATUS_CONTEUDO[p.status] || STATUS_CONTEUDO.ideia).c}"></i>${(STATUS_CONTEUDO[p.status] || STATUS_CONTEUDO.ideia).n}</div>`).join('')}</div></div>`;
      }).join('');
      if(!linhas) return '';
      const noMes = dias.filter(d => d.getMonth() === mesRefConteudo.getMonth());
      const fmt = (d) => `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}`;
      return `<div class="pl-semana">Semana de ${fmt(noMes[0])} a ${fmt(noMes[noMes.length-1])}</div>${linhas}`;
    }).join('');

    corpo = `<div class="pl-cal"><div class="pl-dows">${['SEG','TER','QUA','QUI','SEX','SÁB','DOM'].map(x => `<div>${x}</div>`).join('')}</div>${grade}</div>
      <div class="pl-lista">${lista || `<p class="muted" style="margin:18px 2px;">Nenhum post em ${nomeMes.toLowerCase()}. Toque em "+ Novo post" para começar.</p>`}</div>
      <p class="pl-dica">Clique num dia para criar um post · clique no card para editar · arraste o card para outro dia para mudar a data</p>`;
  }

  raiz.innerHTML = toolbar + resumo + corpo;
}

function mudarMesConteudo(delta){
  mesRefConteudo = new Date(mesRefConteudo.getFullYear(), mesRefConteudo.getMonth() + delta, 1);
  renderPlanner();
}
function irParaHojeConteudo(){
  const h = new Date();
  mesRefConteudo = new Date(h.getFullYear(), h.getMonth(), 1);
  renderPlanner();
}
function mudarVisaoConteudo(v){
  visaoConteudo = v;
  try{ localStorage.setItem('sami_planner_visao', v); }catch(e){}
  renderPlanner();
}
function filtrarRedeConteudo(id){
  redeFiltroConteudo = id;
  renderPlanner();
}

/* ---------- Arrastar e soltar ---------- */
function plArrastar(ev, id){
  _plArrastando = id;
  try{ ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', id); }catch(e){}
  if(ev.currentTarget && ev.currentTarget.classList) ev.currentTarget.classList.add('arrastando');
}
function plFimArraste(ev){
  _plArrastando = null;
  if(ev.currentTarget && ev.currentTarget.classList) ev.currentTarget.classList.remove('arrastando');
  document.querySelectorAll('.pl-dia.alvo, .pl-col.alvo').forEach(el => el.classList.remove('alvo'));
}
function plDragOver(ev){
  if(!_plArrastando) return;
  ev.preventDefault();
  ev.currentTarget.classList.add('alvo');
}
function plDragLeave(ev){
  ev.currentTarget.classList.remove('alvo');
}
async function plSoltarNoDia(ev, iso){
  ev.preventDefault();
  ev.currentTarget.classList.remove('alvo');
  const id = _plArrastando; _plArrastando = null;
  if(!id) return;
  await atualizarCamposPostConteudo(id, { data: iso });
}
async function plSoltarNaColuna(ev, status){
  ev.preventDefault();
  ev.currentTarget.classList.remove('alvo');
  const id = _plArrastando; _plArrastando = null;
  if(!id) return;
  await atualizarCamposPostConteudo(id, { status });
}
/* Atualiza na tela na hora e grava; se der erro, volta ao que está no banco */
async function atualizarCamposPostConteudo(id, campos){
  const p = (window._conteudoPosts || []).find(x => x.id === id);
  if(!p) return;
  const mudou = Object.keys(campos).some(k => p[k] !== campos[k]);
  if(!mudou) return;
  Object.assign(p, campos);
  renderPlanner();
  const r = await sb.from('conteudo_posts').update(campos).eq('id', id);
  if(checarErro(r, 'atualizar post')){ loadConteudo(); return; }
  loadConteudo();
}

/* ---------- Janela do post ---------- */
function erroColunaAusenteConteudo(err){
  if(!err) return false;
  return err.code === 'PGRST204' || /column|coluna/i.test(err.message || '');
}

async function abrirPostConteudo(id, dataInicial, statusInicial){
  await garantirRedesConteudo();
  const redes = window._redesSociais || [];
  const p = id ? (window._conteudoPosts || []).find(x => x.id === id) : null;
  if(id && !p) return;

  let data = p ? p.data : dataInicial;
  if(!data){
    const h = new Date();
    data = (h.getFullYear() === mesRefConteudo.getFullYear() && h.getMonth() === mesRefConteudo.getMonth())
      ? dataLocalISO(h) : dataLocalISO(mesRefConteudo);
  }
  const pre = (!p && window._postPrefill) ? window._postPrefill : null;
  window._postPrefill = null;
  _plEdit = {
    id: p ? p.id : null,
    formato: p ? (p.formato || '') : '',
    rede: p ? (p.rede_id || '') : (pre?.rede_id || redeFiltroConteudo || (redes.length === 1 ? redes[0].id : '')),
    status: p ? (STATUS_CONTEUDO[p.status] ? p.status : 'ideia') : (statusInicial || 'ideia'),
    projeto: p ? (p.projeto_id || '') : (pre?.projeto_id || ''),
  };

  const opcoesFormato = Object.entries(FORMATOS_CONTEUDO).map(([k, f]) =>
    `<button type="button" class="pl-opt ${_plEdit.formato === k ? 'on' : ''}" data-v="${k}" onclick="plEscolher('formato','${k}',true)">${f.ico}${f.n}</button>`).join('');
  const opcoesRede = redes.length === 0
    ? '<span class="muted" style="font-size:13px;">Nenhuma rede cadastrada. Use o botão "+ rede" na tela do Planner.</span>'
    : redes.map(r => `<button type="button" class="pl-opt ${_plEdit.rede === r.id ? 'on' : ''}" data-v="${r.id}" onclick="plEscolher('rede','${r.id}',true)"><i style="background:${esc(r.cor)};border-radius:50%"></i>${esc(r.nome)}</button>`).join('');
  const opcoesEtapa = ORDEM_STATUS_CONTEUDO.map(s =>
    `<button type="button" class="pl-opt st ${_plEdit.status === s ? 'on' : ''}" data-v="${s}" style="--st:${STATUS_CONTEUDO[s].c};--stbg:${STATUS_CONTEUDO[s].bg}" onclick="plEscolher('status','${s}',false)"><i style="background:${STATUS_CONTEUDO[s].c}"></i>${STATUS_CONTEUDO[s].n}</button>`).join('');

  abrirModal(`
    <form onsubmit="salvarPostConteudo(event)" autocomplete="off">
      <div class="pl-mh">
        <input id="plTitulo" class="pl-titulo" required maxlength="140" placeholder="Nome do post (ex: LC 04, Coleção Banheiros)" value="${p ? esc(p.titulo) : (pre ? esc(pre.titulo||'') : '')}" />
        <button type="button" class="pl-x" onclick="fecharModalEditar()" aria-label="Fechar">×</button>
      </div>
      <div class="pl-l" style="margin-top:4px">Formato</div>
      <div class="pl-opts" data-grupo="formato">${opcoesFormato}</div>
      <div class="pl-linha">
        <div><div class="pl-l">Rede</div><div class="pl-opts" data-grupo="rede">${opcoesRede}</div></div>
        <div><div class="pl-l">Data <span id="plDiaSemana" class="pl-dsem"></span></div><input id="plData" class="pl-in" type="date" required value="${esc(data)}" oninput="plAtualizarDiaSemana()" /></div>
      </div>
      <div class="pl-l">Projeto (opcional)</div>
      <select id="plProjeto" class="pl-in"><option value="">Sem projeto vinculado</option>${(window._projetosConteudo||[]).map(pr => `<option value="${pr.id}" ${_plEdit.projeto===pr.id?'selected':''}>${esc(pr.nome)}</option>`).join('')}</select>
      <div class="pl-l">Etapa</div>
      <div class="pl-opts" data-grupo="status">${opcoesEtapa}</div>
      <div class="pl-l">Legenda <button type="button" class="pl-copiar" onclick="plCopiarLegenda()">copiar legenda + hashtags</button></div>
      <textarea id="plLegenda" class="pl-ta" rows="4" placeholder="Texto do post">${p ? esc(p.legenda || '') : (pre ? esc(pre.legenda||'') : '')}</textarea>
      <div class="pl-l">Hashtags</div>
      <input id="plHashtags" class="pl-in" placeholder="#arquitetura #interiores" value="${p ? esc(p.hashtags || '') : (pre ? esc(pre.hashtags||'') : '')}" />
      <div class="pl-l">Link da arte (Canva, Drive…)</div>
      <input id="plLink" class="pl-in" type="url" placeholder="https://" value="${p ? esc(p.link_arte || '') : ''}" />
      <div class="pl-l">Observações <span class="pl-dsem">(só para a equipe)</span></div>
      <textarea id="plObs" class="pl-ta" rows="2" placeholder="Anotações, ideias, o que falta fazer">${p ? esc(p.descricao || '') : ''}</textarea>
      <div class="pl-rod">
        ${p ? '<button type="button" class="pl-del" onclick="excluirPostConteudo()">Excluir</button>' : ''}
        <div class="pl-sp"></div>
        ${p ? '<button type="button" class="pl-ghost" onclick="duplicarPostConteudo()">Duplicar</button>' : ''}
        <button type="button" class="pl-ghost" onclick="fecharModalEditar()">Cancelar</button>
        <button type="submit" class="btn">Salvar</button>
      </div>
    </form>`, { classe: 'pl-modal-box', tipo: 'pl' });
  plAtualizarDiaSemana();
  if(!p) setTimeout(() => { const t = document.getElementById('plTitulo'); if(t) t.focus(); }, 60);
}

function plEscolher(campo, valor, alternavel){
  if(!_plEdit) return;
  _plEdit[campo] = (alternavel && _plEdit[campo] === valor) ? '' : valor;
  document.querySelectorAll(`#modalEditarConteudo [data-grupo="${campo}"] .pl-opt`).forEach(b => b.classList.toggle('on', b.dataset.v === _plEdit[campo]));
}
function plAtualizarDiaSemana(){
  const el = document.getElementById('plDiaSemana');
  const v = document.getElementById('plData')?.value;
  if(!el) return;
  el.textContent = v ? '· ' + new Date(v + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'long' }) : '';
}
function plCopiarLegenda(){
  const leg = document.getElementById('plLegenda').value.trim();
  const hash = document.getElementById('plHashtags').value.trim();
  if(!leg && !hash){ alert('Ainda não tem legenda nem hashtags para copiar.'); return; }
  copiarTexto(leg + (hash ? '\n\n' + hash : ''));
}

async function salvarPostConteudo(e){
  e.preventDefault();
  if(!_plEdit) return;
  const titulo = document.getElementById('plTitulo').value.trim();
  const data = document.getElementById('plData').value;
  if(!titulo){ alert('Dê um nome ao post.'); return; }
  if(!data){ alert('Escolha a data do post.'); return; }
  const base = {
    titulo, data,
    status: _plEdit.status,
    rede_id: _plEdit.rede || null,
    descricao: document.getElementById('plObs').value.trim() || null,
  };
  const extras = {
    formato: _plEdit.formato || null,
    legenda: document.getElementById('plLegenda').value.trim() || null,
    hashtags: document.getElementById('plHashtags').value.trim() || null,
    link_arte: document.getElementById('plLink').value.trim() || null,
    projeto_id: document.getElementById('plProjeto').value || null,
  };
  const gravar = (dados) => _plEdit.id
    ? sb.from('conteudo_posts').update(dados).eq('id', _plEdit.id)
    : sb.from('conteudo_posts').insert(dados);

  let r = await gravar({ ...base, ...extras });
  let semSql46 = false;
  if(r && r.error && erroColunaAusenteConteudo(r.error)){
    // o SQL 46 ainda não foi rodado: grava só o que já existia no banco
    r = await gravar(base);
    semSql46 = !(r && r.error);
  }
  if(checarErro(r, 'salvar post')) return;
  fecharModalEditar();
  if(semSql46) alert('Salvei o nome, a data, a rede e a etapa. Formato, legenda, hashtags e link da arte só ficam guardados depois que você rodar o SQL 46 no Supabase.');
  loadConteudo();
}

async function duplicarPostConteudo(){
  const p = (window._conteudoPosts || []).find(x => x.id === (_plEdit && _plEdit.id));
  if(!p) return;
  const base = { titulo: `${p.titulo} (cópia)`, data: p.data, status: 'ideia', rede_id: p.rede_id || null, descricao: p.descricao || null };
  const extras = { formato: p.formato || null, legenda: p.legenda || null, hashtags: p.hashtags || null, link_arte: p.link_arte || null };
  let r = await sb.from('conteudo_posts').insert({ ...base, ...extras }).select('id').single();
  if(r && r.error && erroColunaAusenteConteudo(r.error)) r = await sb.from('conteudo_posts').insert(base).select('id').single();
  if(checarErro(r, 'duplicar post')) return;
  const novoId = r.data && r.data.id;
  fecharModalEditar();
  await loadConteudo();
  if(novoId) abrirPostConteudo(novoId);
}

async function excluirPostConteudo(){
  if(!_plEdit || !_plEdit.id) return;
  await excluirComConfirmacao('conteudo_posts', _plEdit.id, 'esse post', () => { fecharModalEditar(); loadConteudo(); });
}

/* Atalho "+ Novo conteúdo" da tela Início */
function novoPostRapidoConteudo(){
  navigate('conteudo');
  setTimeout(() => abrirPostConteudo(null), 200);
}

// Cria um post no Planner a partir de um roteiro pronto, levando título, legenda, hashtags, rede, projeto e data.
function criarPostDeRoteiro(id){
  const r = (window._roteiros||[]).find(x => x.id===id);
  if(!r) return;
  window._postPrefill = { titulo: r.titulo, legenda: r.legenda, hashtags: r.hashtags, rede_id: r.rede_id, projeto_id: r.projeto_id };
  navigate('conteudo', { subaba: 'planner' });
  setTimeout(() => abrirPostConteudo(null, r.data_prevista || null, 'ideia'), 200);
}

/* ---------- Redes e perfis ---------- */
function abrirRedesConteudo(){
  const redes = window._redesSociais || [];
  const contagem = new Map();
  (window._conteudoPosts || []).forEach(p => { if(p.rede_id) contagem.set(p.rede_id, (contagem.get(p.rede_id) || 0) + 1); });
  abrirModal(`
    <div class="pl-mh"><p class="pl-titulo" style="border:none;font-size:20px;padding:0;margin:0;">Redes e perfis</p><button type="button" class="pl-x" onclick="fecharModalEditar()" aria-label="Fechar">×</button></div>
    <p class="muted" style="margin:0 0 14px;font-size:13px;">Cadastre cada lugar onde você publica: Instagram, Pinterest, Facebook, YouTube, blog… Cada um tem a sua cor, que aparece nos posts.</p>
    ${redes.length === 0 ? '<p class="muted" style="font-size:13px;">Nenhuma rede cadastrada ainda.</p>' : redes.map(r => `
      <div class="pl-rede-lin">
        <input type="color" value="${esc(r.cor)}" onchange="salvarRedeConteudo('${r.id}',{cor:this.value})" aria-label="Cor" />
        <input class="pl-in" value="${esc(r.nome)}" maxlength="60" onchange="salvarRedeConteudo('${r.id}',{nome:this.value.trim()},this)" aria-label="Nome da rede" />
        <span class="pl-rede-qtd">${contagem.get(r.id) || 0} ${(contagem.get(r.id) || 0) === 1 ? 'post' : 'posts'}</span>
        <button type="button" class="remove-link" onclick="excluirRedeConteudo('${r.id}')">remover</button>
      </div>`).join('')}
    <form class="pl-rede-nova" onsubmit="criarRedeSocial(event)">
      <input id="rsCor" type="color" value="#AC7455" aria-label="Cor" />
      <input id="rsNome" class="pl-in" required maxlength="60" placeholder="Nova rede (ex: Pinterest, Facebook)" />
      <button type="submit" class="btn">Adicionar</button>
    </form>
    <div class="pl-rod"><div class="pl-sp"></div><button type="button" class="pl-ghost" onclick="fecharModalEditar()">Fechar</button></div>`,
    { classe: 'pl-modal-box pl-redes', tipo: 'pl' });
}
async function criarRedeSocial(e){
  e.preventDefault();
  const nome = document.getElementById('rsNome').value.trim();
  const cor = document.getElementById('rsCor').value;
  if(!nome) return;
  const r = await sb.from('redes_sociais_config').insert({ nome, cor });
  if(checarErro(r, 'cadastrar rede')) return;
  await loadConteudo();
  abrirRedesConteudo();
}
async function salvarRedeConteudo(id, campos, inputEl){
  if('nome' in campos && !campos.nome){
    const atual = (window._redesSociais || []).find(r => r.id === id);
    if(inputEl && atual) inputEl.value = atual.nome;
    return;
  }
  const r = await sb.from('redes_sociais_config').update(campos).eq('id', id);
  if(checarErro(r, 'salvar rede')) return;
  loadConteudo();
}
async function excluirRedeConteudo(id){
  await excluirComConfirmacao('redes_sociais_config', id, 'essa rede (os posts dela continuam, só ficam sem rede)', async () => {
    if(redeFiltroConteudo === id) redeFiltroConteudo = '';
    await loadConteudo();
    abrirRedesConteudo();
  });
}

/* ================= BUSCA GERAL ================= */
let buscaGeralTimeout = null;
function buscaGeral(termo){
  clearTimeout(buscaGeralTimeout);
  const cont = document.getElementById('buscaGeralResultados');
  if(!termo || termo.trim().length < 2){ cont.classList.add('hidden'); cont.innerHTML=''; return; }
  buscaGeralTimeout = setTimeout(() => executarBuscaGeral(termo.trim()), 250);
}

async function executarBuscaGeral(termo){
  const cont = document.getElementById('buscaGeralResultados');
  const like = `%${termo}%`;

  const [{ data: projetos }, { data: clientes }, { data: tarefas }, { data: fornecedores }] = await Promise.all([
    sb.from('projetos').select('id,nome').ilike('nome', like).limit(5),
    sb.from('clientes').select('id,nome_completo').ilike('nome_completo', like).limit(5),
    sb.from('tarefas').select('id,titulo,projeto_id,projetos(nome)').ilike('titulo', like).limit(5),
    sb.from('fornecedores').select('id,nome').ilike('nome', like).limit(5),
  ]);

  const grupos = [
    { label: 'Projetos', itens: (projetos||[]).map(p => ({ texto: p.nome, sub: null, acao: `navigate('projeto-detalhe',{projetoId:'${p.id}'})` })) },
    { label: 'Clientes', itens: (clientes||[]).map(c => ({ texto: c.nome_completo, sub: null, acao: `navigate('cliente-detalhe',{clienteId:'${c.id}'})` })) },
    { label: 'Tarefas', itens: (tarefas||[]).map(t => ({ texto: t.titulo, sub: t.projetos?.nome, acao: `navigate('projeto-detalhe',{projetoId:'${t.projeto_id}'})` })) },
    { label: 'Fornecedores', itens: (fornecedores||[]).map(f => ({ texto: f.nome, sub: null, acao: `navigate('fornecedores')` })) },
  ].filter(g => g.itens.length > 0);

  if(grupos.length===0){
    cont.innerHTML = '<p class="search-empty">Nada encontrado.</p>';
  } else {
    cont.innerHTML = grupos.map(g => `
      <p class="search-group-label">${g.label}</p>
      ${g.itens.map(i => `
        <div class="search-item" onclick="${i.acao}; fecharBusca();">
          ${esc(i.texto)}${i.sub ? `<div class="sub">${esc(i.sub)}</div>` : ''}
        </div>`).join('')}
    `).join('');
  }
  cont.classList.remove('hidden');
}

function fecharBusca(){
  document.getElementById('buscaGeralInput').value = '';
  document.getElementById('buscaGeralResultados').classList.add('hidden');
}
document.addEventListener('click', (e) => {
  const wrap = document.querySelector('.search-wrap');
  if(wrap && !wrap.contains(e.target)) document.getElementById('buscaGeralResultados')?.classList.add('hidden');
});

/* ================= PAINEL DE IDEIAS (Conteúdo) ================= */
async function uploadImagemIdeia(file){
  if(!file) return null;
  const ext = file.name.split('.').pop();
  const nomeArquivo = `${crypto.randomUUID ? crypto.randomUUID() : Date.now()}.${ext}`;
  const { error } = await sb.storage.from('conteudo-ideias').upload(nomeArquivo, file, { upsert: true });
  if(error){ alert('Não consegui enviar a imagem: ' + error.message); return null; }
  const { data } = sb.storage.from('conteudo-ideias').getPublicUrl(nomeArquivo);
  return data?.publicUrl || null;
}

async function loadIdeias(){
  const { data: ideias } = await sb
    .from('conteudo_ideias')
    .select('id,titulo,imagem_url,nota,rede_id,link_url,tag,redes_sociais_config(nome,cor)')
    .order('criado_em', { ascending: false });
  window._ideias = ideias || [];

  const cont = document.getElementById('gridIdeias');
  cont.innerHTML = window._ideias.length===0
    ? '<p class="muted">Nenhuma referência salva ainda — adicione prints e ideias que encontrar por aí.</p>'
    : window._ideias.map(i => `
      <div class="card" style="padding:10px;">
        ${i.imagem_url ? `<div class="proj-thumb" style="background-image:url('${esc(i.imagem_url)}');margin-bottom:8px;"></div>` : ''}
        ${i.titulo ? `<p style="font-size:13px;font-weight:500;margin:0 0 2px;">${esc(i.titulo)}</p>` : ''}
        ${i.tag ? `<span class="badge clay" style="margin-bottom:4px;">${esc(i.tag)}</span>` : ''}
        ${i.redes_sociais_config ? `<span class="badge line" style="color:${i.redes_sociais_config.cor};margin-bottom:4px;">${esc(i.redes_sociais_config.nome)}</span>` : ''}
        ${i.link_url ? `<p style="margin:4px 0;"><a href="${esc(i.link_url)}" target="_blank" rel="noopener" style="font-size:12.5px;color:var(--terracotta);">abrir link</a></p>` : ''}
        ${i.nota ? `<p style="font-size:12px;color:var(--graphite);margin:4px 0;">${esc(i.nota)}</p>` : ''}
        <button class="remove-link" onclick="excluirIdeia('${i.id}')">remover</button>
      </div>`).join('');
}

async function criarIdeia(e){
  e.preventDefault();
  const arquivo = document.getElementById('idImagem').files[0];
  const titulo = document.getElementById('idTitulo').value.trim();
  const link = document.getElementById('idLink').value.trim();
  const nota = document.getElementById('idNota').value.trim();
  if(!arquivo && !titulo && !link && !nota){ alert('Escreva um título, um link ou uma nota, ou escolha uma imagem.'); return; }
  const imagemUrl = arquivo ? await uploadImagemIdeia(arquivo) : null;
  if(arquivo && !imagemUrl) return;

  const base = {
    titulo: titulo || null,
    rede_id: document.getElementById('idRede').value || null,
    nota: nota || null,
    imagem_url: imagemUrl,
  };
  const extras = { link_url: link || null, tag: document.getElementById('idTag').value.trim() || null };
  let resultado = await sb.from('conteudo_ideias').insert({ ...base, ...extras });
  if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)) resultado = await sb.from('conteudo_ideias').insert(base);
  if(checarErro(resultado, 'salvar ideia')) return;
  e.target.reset();
  toggleForm('formNovaIdeia', false);
  loadIdeias();
}
async function excluirIdeia(id){
  await excluirComConfirmacao('conteudo_ideias', id, 'essa referência', () => loadIdeias());
}

/* ================= CRONOGRAMA (Gantt) ================= */
const CORES_STATUS_GANTT = { pendente: 'var(--clay)', em_andamento: 'var(--terracotta)', concluida: 'var(--sage)' };
const CORES_STATUS_GANTT_HEX = { pendente: '#9C6B4F', em_andamento: '#AC7455', concluida: '#5C6E5A' };

async function loadCronograma(){
  const { data: projetos } = await sb.from('projetos').select('id,nome,status').order('nome');
  window._projetosGantt = projetos || [];

  const sel = document.getElementById('ganttSeletor');
  sel.innerHTML = '<option value="geral">Visão geral — todos os projetos</option>' +
    (projetos||[]).map(p => `<option value="${p.id}">${esc(p.nome)}</option>`).join('');

  renderCronograma();
}

function diasEntre(a, b){ return Math.round((b - a) / (1000*60*60*24)); }

function montarGantt(itens, minDate, maxDate){
  const cont = document.getElementById('ganttContainer');
  const totalDias = Math.max(1, diasEntre(minDate, maxDate));
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const pctHoje = ((diasEntre(minDate, hoje) / totalDias) * 100).toFixed(2);
  const diaLarguraPct = 100 / totalDias;

  // Marcadores de mês
  const meses = [];
  let cursor = new Date(minDate.getFullYear(), minDate.getMonth(), 1);
  while(cursor <= maxDate){
    const pct = Math.max(0, (diasEntre(minDate, cursor) / totalDias) * 100);
    meses.push({ label: `${MESES[cursor.getMonth()].slice(0,3)}/${String(cursor.getFullYear()).slice(2)}`, pct });
    cursor = new Date(cursor.getFullYear(), cursor.getMonth()+1, 1);
  }

  // Marcadores de dia: todo dia se o período for curto, senão só de 7 em 7 (semanal)
  const passoDias = totalDias <= 45 ? 1 : totalDias <= 120 ? 7 : null;
  const dias = [];
  if(passoDias){
    for(let d = 0; d <= totalDias; d += passoDias){
      const data = new Date(minDate); data.setDate(data.getDate() + d);
      dias.push({ label: String(data.getDate()), pct: (d / totalDias) * 100 });
    }
  }

  const linhasHtml = itens.map(item => {
    const inicioPct = Math.max(0, (diasEntre(minDate, item.inicio) / totalDias) * 100);
    const fimPct = Math.min(100, (diasEntre(minDate, item.fim) / totalDias) * 100);
    const largura = Math.max(0.8, fimPct - inicioPct);
    // 1.5 — data de fim anterior ao início: barra em vermelho e aviso, em vez
    // de desenhar uma barrinha qualquer como se estivesse certo.
    const invertido = item.fim < item.inicio;
    const cor = invertido ? 'var(--alert)' : (CORES_STATUS_GANTT[item.status] || 'var(--terracotta)');
    return `<div class="gantt-row">
      <div class="gantt-row-label" style="cursor:${item.onClick?'pointer':'default'};" ${item.onClick ? `onclick="${item.onClick}"` : ''}>
        <p>${esc(item.nome)}</p>
        <span>${item.sub ? esc(item.sub) : ''}${invertido ? ' · <span style="color:var(--alert);">datas invertidas</span>' : ''}</span>
      </div>
      <div class="gantt-track" style="background-image:repeating-linear-gradient(to right, var(--line) 0, var(--line) 1px, transparent 1px, transparent ${diaLarguraPct}%);">
        <div class="gantt-today" style="left:${pctHoje}%;"></div>
        <div class="gantt-bar" title="${esc(item.nome)}: ${item.inicio.toLocaleDateString('pt-BR')} a ${item.fim.toLocaleDateString('pt-BR')}${invertido ? ' — atenção: a data de fim é anterior à de início' : ''}" style="left:${inicioPct}%;width:${largura}%;background:${cor};"></div>
      </div>
    </div>`;
  }).join('');

  cont.innerHTML = `
    <div class="gantt-months">${meses.map(m => `<span class="gantt-month-tick" style="left:${m.pct}%;">${m.label}</span>`).join('')}</div>
    ${dias.length>0 ? `<div class="gantt-days">${dias.map(d => `<span class="gantt-day-tick" style="left:${d.pct}%;">${d.label}</span>`).join('')}</div>` : ''}
    ${linhasHtml}
  `;
}

async function renderCronograma(){
  const selecionado = document.getElementById('ganttSeletor').value;
  const cont = document.getElementById('ganttContainer');
  const aviso = document.getElementById('ganttAviso');
  aviso.textContent = '';

  if(selecionado === 'geral'){
    const { data: projetos } = await sb.from('projetos').select('id,nome,status,data_inicio_obra,data_prevista,criado_em').neq('status','cancelado');
    const comData = (projetos||[]).filter(p => p.data_prevista);
    // 1.5/4.3 — projetos sem previsão de entrega aparecem numa seção própria,
    // em vez de sumirem do cronograma (era o caso do Ariovaldo).
    const semDataProjetos = (projetos||[]).filter(p => !p.data_prevista);
    const htmlSemData = semDataProjetos.length > 0 ? `
      <div style="margin-top:22px;">
        <p class="label" style="margin:0 0 8px;">Sem data prevista</p>
        ${semDataProjetos.map(p => `
          <div class="quicklink-item" style="cursor:pointer;" onclick="navigate('projeto-detalhe',{projetoId:'${p.id}'})">
            <span>${esc(p.nome)} <span class="sub" style="color:var(--graphite);">· ${esc(STATUS_PROJETO_LABEL[p.status] || p.status)}</span></span>
            <span class="badge line">sem previsão de entrega</span>
          </div>`).join('')}
      </div>` : '';
    if(comData.length===0){
      cont.innerHTML = '<p class="muted" style="padding:16px;">Nenhum projeto com "Previsão de entrega" preenchida ainda — vá em cada projeto e complete essa data pra ela aparecer aqui.</p>' + htmlSemData;
      return;
    }
    const itens = comData.map(p => ({
      nome: p.nome,
      sub: STATUS_PROJETO_LABEL[p.status] || p.status,
      inicio: new Date(p.data_inicio_obra || p.criado_em),
      fim: new Date(p.data_prevista + 'T00:00:00'),
      status: p.status === 'concluido' ? 'concluida' : p.status === 'em_andamento' ? 'em_andamento' : 'pendente',
      onClick: `navigate('projeto-detalhe',{projetoId:'${p.id}'})`,
    }));
    const minDate = new Date(Math.min(...itens.map(i => i.inicio)));
    const maxDate = new Date(Math.max(...itens.map(i => i.fim)));
    montarGantt(itens, minDate, maxDate);
    if(htmlSemData) cont.innerHTML += htmlSemData;
  } else {
    const { data: etapas } = await sb.from('etapas').select('nome,status,data_inicio,data_fim').eq('projeto_id', selecionado);
    const comData = (etapas||[]).filter(e => e.data_inicio && e.data_fim);
    const semDataEtapas = (etapas||[]).filter(e => !(e.data_inicio && e.data_fim));
    const htmlSemDataEtapas = semDataEtapas.length > 0 ? `
      <div style="margin-top:22px;">
        <p class="label" style="margin:0 0 8px;">Sem datas</p>
        ${semDataEtapas.map(e => `
          <div class="quicklink-item">
            <span>${esc(e.nome)} <span class="sub" style="color:var(--graphite);">· ${e.status==='pendente'?'Pendente':e.status==='em_andamento'?'Em andamento':'Concluída'}</span></span>
            <span class="badge line">${!e.data_inicio && !e.data_fim ? 'sem início e fim' : !e.data_inicio ? 'sem início' : 'sem fim'}</span>
          </div>`).join('')}
      </div>` : '';
    if(comData.length===0){
      cont.innerHTML = '<p class="muted" style="padding:16px;">Nenhuma etapa desse projeto tem data de início E fim preenchidas ainda. Vá na aba Etapas do projeto e complete essas datas.</p>' + htmlSemDataEtapas;
      return;
    }
    const itens = comData.map(e => ({
      nome: e.nome,
      sub: e.status==='pendente'?'Pendente':e.status==='em_andamento'?'Em andamento':'Concluída',
      inicio: new Date(e.data_inicio + 'T00:00:00'),
      fim: new Date(e.data_fim + 'T00:00:00'),
      status: e.status,
    }));
    const minDate = new Date(Math.min(...itens.map(i => i.inicio)));
    const maxDate = new Date(Math.max(...itens.map(i => i.fim)));
    montarGantt(itens, minDate, maxDate);
    if(htmlSemDataEtapas) cont.innerHTML += htmlSemDataEtapas;
  }
}

/* ================= ANEXOS (projeto/etapa/tarefa) ================= */
async function uploadAnexo(file){
  if(!file) return null;
  const ext = file.name.split('.').pop();
  const nomeArquivo = `${crypto.randomUUID ? crypto.randomUUID() : Date.now()}.${ext}`;
  const { error } = await sb.storage.from('anexos').upload(nomeArquivo, file);
  if(error){ alert('Não consegui enviar o arquivo: ' + error.message); return null; }
  const { data } = sb.storage.from('anexos').getPublicUrl(nomeArquivo);
  return data?.publicUrl || null;
}


/* ================= ENTREGAS E REVISÕES =================
   Registro do que foi enviado: documento, revisão, data, para quem e canal.
   A revisão mais recente de cada documento é a vigente; as anteriores
   aparecem como substituídas. */
const CANAL_ENTREGA_LABEL = {
  portal:'portal do cliente', whatsapp:'WhatsApp', email:'e-mail',
  presencial:'presencial / impresso', outro:'outro canal',
};

async function loadEntregas(){
  const [{ data: entregas, error }, { data: etapas }] = await Promise.all([
    sb.from('projeto_entregas')
      .select('*, etapas(nome)')
      .eq('projeto_id', projetoAtualId)
      .order('data_envio', { ascending:false })
      .order('criado_em', { ascending:false }),
    sb.from('etapas').select('id,nome').eq('projeto_id', projetoAtualId).order('ordem'),
  ]);
  const cont = document.getElementById('listaEntregas');
  if(error){
    cont.innerHTML = '<p class="muted">As entregas precisam do SQL entregas-revisoes.sql rodado 1 vez no Supabase.</p>';
    return;
  }
  document.getElementById('enEtapa').innerHTML = '<option value="">Sem etapa vinculada</option>' +
    (etapas || []).map(e => `<option value="${e.id}">${esc(e.nome)}</option>`).join('');
  const documentos = [...new Set((entregas || []).map(e => e.documento))];
  document.getElementById('enDocumentosLista').innerHTML =
    documentos.map(d => `<option value="${esc(d)}"></option>`).join('');
  const dataEl = document.getElementById('enData');
  if(!dataEl.value) dataEl.value = dataLocalISO();

  if(!entregas || entregas.length === 0){
    cont.innerHTML = '<p class="muted">Nenhuma entrega registrada ainda.</p>';
    return;
  }
  const documentosVistos = new Set();
  const idsVigentes = new Set();
  entregas.forEach(e => {
    const chave = e.documento.trim().toLowerCase();
    if(!documentosVistos.has(chave)){
      documentosVistos.add(chave);
      idsVigentes.add(e.id);
    }
  });
  const ehVigente = e => idsVigentes.has(e.id);

  cont.innerHTML = entregas.map(e => {
    const vigente = ehVigente(e);
    const detalhe = [
      e.etapas?.nome || '',
      `enviada em ${fmtDataBR(e.data_envio)}`,
      e.destinatario ? `para ${e.destinatario}` : '',
      e.canal ? CANAL_ENTREGA_LABEL[e.canal] || e.canal : '',
    ].filter(Boolean).join(' · ');
    return `
    <div class="task-card" style="${vigente ? '' : 'opacity:.55;'}">
      <div style="display:flex;justify-content:space-between;gap:10px;">
        <div>
          <p style="font-size:14px;font-weight:500;margin:0;${vigente ? '' : 'text-decoration:line-through;'}">${esc(e.documento)} · ${esc(e.revisao)}
            <span class="badge" style="background:${vigente ? '#E7ECDF' : 'var(--paper)'};color:${vigente ? '#43543F' : 'var(--graphite)'};text-decoration:none;">${vigente ? 'Vigente' : 'Substituída'}</span>
          </p>
          <p style="font-size:12px;color:var(--graphite);margin:3px 0 0;">${esc(detalhe)}</p>
          ${e.observacao ? `<p style="font-size:12px;color:var(--graphite);margin:2px 0 0;">${esc(e.observacao)}</p>` : ''}
        </div>
        <div style="text-align:right;font-size:12px;display:flex;flex-direction:column;gap:4px;">
          ${e.arquivo_url ? `<a href="${esc(e.arquivo_url)}" target="_blank" rel="noopener" style="color:var(--terracotta);">${esc(e.nome_arquivo || 'arquivo')}</a>` : ''}
          ${e.link ? `<a href="${esc(e.link)}" target="_blank" rel="noopener" style="color:var(--terracotta);">link</a>` : ''}
          <button class="remove-link" onclick="excluirEntrega('${e.id}')">remover</button>
        </div>
      </div>
    </div>`;
  }).join('');
}

async function registrarEntrega(e){
  e.preventDefault();
  const arquivo = document.getElementById('enArquivo').files[0];
  let arquivoUrl = null, nomeArquivo = null;
  if(arquivo){
    arquivoUrl = await uploadAnexo(arquivo);
    if(!arquivoUrl) return;
    nomeArquivo = arquivo.name;
  }
  const resultado = await sb.from('projeto_entregas').insert({
    projeto_id: projetoAtualId,
    documento: document.getElementById('enDocumento').value.trim(),
    revisao: document.getElementById('enRevisao').value.trim(),
    etapa_id: document.getElementById('enEtapa').value || null,
    data_envio: document.getElementById('enData').value,
    destinatario: document.getElementById('enDestinatario').value.trim() || null,
    canal: document.getElementById('enCanal').value || null,
    link: document.getElementById('enLink').value.trim() || null,
    arquivo_url: arquivoUrl,
    nome_arquivo: nomeArquivo,
    observacao: document.getElementById('enObservacao').value.trim() || null,
  });
  if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)){
    alert('As entregas precisam do SQL entregas-revisoes.sql rodado 1 vez no Supabase.');
    return;
  }
  if(checarErro(resultado, 'registrar entrega')) return;
  e.target.reset();
  toggleForm('formEntrega', false);
  loadEntregas();
}
async function excluirEntrega(id){
  await excluirComConfirmacao('projeto_entregas', id, 'esse registro de entrega', () => loadEntregas());
}

async function loadAnexos(){
  const [{ data: anexos }, { data: etapas }, { data: tarefas }] = await Promise.all([
    sb.from('anexos').select('id,nome_arquivo,url,etapa_id,tarefa_id,visivel_cliente,criado_em,etapas(nome),tarefas(titulo)').eq('projeto_id', projetoAtualId).order('criado_em',{ascending:false}),
    sb.from('etapas').select('id,nome').eq('projeto_id', projetoAtualId),
    sb.from('tarefas').select('id,titulo').eq('projeto_id', projetoAtualId),
  ]);

  const cont = document.getElementById('listaAnexos');
  cont.innerHTML = (anexos||[]).length===0
    ? '<p class="muted">Nenhum anexo ainda — envie plantas, contratos, PDFs...</p>'
    : anexos.map(a => `
      <div class="task-card" style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <a href="${esc(a.url)}" target="_blank" rel="noopener" style="font-size:13.5px;color:var(--ink);">${esc(a.nome_arquivo)}</a>
          <div style="margin-top:4px;">
            ${a.etapas?.nome ? `<span class="badge line">${esc(a.etapas.nome)}</span>` : ''}
            ${a.tarefas?.titulo ? `<span class="badge line">${esc(a.tarefas.titulo)}</span>` : ''}
            <button type="button" class="badge ${a.visivel_cliente?'line':''}" style="cursor:pointer;border:1px solid var(--line);background:${a.visivel_cliente?'var(--sage)':'transparent'};color:${a.visivel_cliente?'#fff':'var(--graphite)'};" onclick="alternarVisibilidadeAnexo('${a.id}', ${a.visivel_cliente})">${a.visivel_cliente ? '✓ visível pro cliente' : 'mostrar pro cliente'}</button>
          </div>
        </div>
        <button class="remove-link" onclick="excluirAnexo('${a.id}')">remover</button>
      </div>`).join('');
}

async function adicionarAnexo(e){
  e.preventDefault();
  const arquivo = document.getElementById('anArquivo').files[0];
  if(!arquivo){ alert('Escolha um arquivo primeiro.'); return; }

  const url = await uploadAnexo(arquivo);
  if(!url) return;

  const resultado = await sb.from('anexos').insert({
    projeto_id: projetoAtualId,
    etapa_id: document.getElementById('anEtapa').value || null,
    tarefa_id: document.getElementById('anTarefa').value || null,
    nome_arquivo: arquivo.name,
    url,
    visivel_cliente: document.getElementById('anVisivelCliente').checked,
  });
  if(checarErro(resultado, 'salvar anexo')) return;
  e.target.reset();
  loadAnexos();
}
async function excluirAnexo(id){
  await excluirComConfirmacao('anexos', id, 'esse anexo', () => loadAnexos());
}
async function alternarVisibilidadeAnexo(id, visivelAtual){
  const resultado = await sb.from('anexos').update({ visivel_cliente: !visivelAtual }).eq('id', id);
  if(checarErro(resultado, 'atualizar visibilidade do anexo')) return;
  loadAnexos();
}

/* ================= MURAL DE RECADOS ================= */
function renderRecados(recados){
  const cont = document.getElementById('listaRecados');
  if(recados.length===0){
    cont.innerHTML = '<p class="muted" style="padding:16px;">Nenhum recado ainda.</p>';
    return;
  }
  cont.innerHTML = recados.map((r, i) => {
    const d = new Date(r.criado_em);
    const agora = new Date();
    const mesmoDia = d.toDateString() === agora.toDateString();
    const quando = mesmoDia
      ? d.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' })
      : d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' });
    return `<div class="recado">
      <div class="recado-topo">
        <span class="recado-autor">${esc(r.autor_nome)}</span>
        <span class="recado-hora">${quando} · <button class="btn-ghost" style="padding:0;font-size:11px;color:var(--graphite);" onclick="excluirRecado('${r.id}')">remover</button></span>
      </div>
      <p class="recado-texto">${esc(r.texto)}</p>
    </div>`;
  }).join('');
}

async function enviarRecado(e){
  e.preventDefault();
  const autor = document.getElementById('rcAutor').value.trim();
  const texto = document.getElementById('rcTexto').value.trim();
  if(!autor || !texto) return;
  localStorage.setItem('sami_nome_recado', autor);
  const resultado = await sb.from('mural_recados').insert({ autor_nome: autor, texto });
  if(checarErro(resultado, 'enviar recado')) return;
  document.getElementById('rcTexto').value = '';
  loadInicio();
}
async function excluirRecado(id){
  await excluirComConfirmacao('mural_recados', id, 'esse recado', () => loadInicio());
}

/* ================= DESPESAS (saídas) ================= */
async function loadDespesas(){
  document.getElementById('dpProjeto').dataset.opcional = 'true';
  await preencherSelectProjetos('dpProjeto');

  const { data: despesas } = await sb
    .from('despesas')
    .select('id,descricao,categoria,valor,vencimento,status,projeto_id,pago_por,forma_pagamento,parcela_atual,parcelas_total,valor_acerto,acerto_feito,projetos(nome)')
    .order('vencimento', { ascending: true });
  window._despesasTodas = despesas || [];
  window._despesas = filtrarPorPeriodo(window._despesasTodas, 'vencimento');

  let pago=0, pendente=0, atrasado=0;
  window._despesas.forEach(d => {
    const s = statusEfetivoGenerico(d);
    if(s==='pago') pago += Number(d.valor);
    else if(s==='atrasado') atrasado += Number(d.valor);
    else pendente += Number(d.valor);
  });
  const total = pago+pendente+atrasado;

  document.getElementById('despesasResumo').innerHTML = `
    <div class="card"><p class="label">Total geral</p><p style="font-size:18px;font-weight:600;">${fmtMoeda(total)}</p></div>
    <div class="card"><p class="label">Pago</p><p style="font-size:18px;font-weight:600;color:${CORES.pago};">${fmtMoeda(pago)}</p></div>
    <div class="card"><p class="label">Pendente</p><p style="font-size:18px;font-weight:600;color:${CORES.pendente};">${fmtMoeda(pendente)}</p></div>
    <div class="card"><p class="label">Atrasado</p><p style="font-size:18px;font-weight:600;color:${CORES.atrasado};">${fmtMoeda(atrasado)}</p></div>`;

  renderAcertoSocias(window._despesasTodas);
  document.getElementById('tabelaDespesas').innerHTML = window._despesas.length===0
    ? '<tr><td colspan="5" class="muted">Nenhuma despesa lançada ainda.</td></tr>'
    : window._despesas.map(d => {
      const s = statusEfetivoGenerico(d);
      return `<tr>
        <td><p style="margin:0;">${esc(d.descricao)}</p><p style="margin:2px 0 0;font-size:12px;color:var(--graphite);">${esc(d.categoria||'')}${d.projetos?.nome ? ' · '+esc(d.projetos.nome) : ''}${d.parcelas_total>1 ? ' · parcela '+d.parcela_atual+'/'+d.parcelas_total : ''}${d.pago_por && d.pago_por!=='escritorio' ? ' · pago por '+(d.pago_por==='sabrina'?'Sabrina':'Mirella') : ''}</p></td>
        <td>${fmtDataBR(d.vencimento)}</td>
        <td>${fmtMoeda(d.valor)}</td>
        <td>${s==='pago'
          ? `<span class="pill" style="color:${CORES.pago};border-color:${CORES.pago};">Pago</span>`
          : `<button class="pill" style="color:${CORES[s]};border-color:${CORES[s]};" onclick="marcarDespesaPaga('${d.id}')">${s==='atrasado'?'Atrasado':'Pendente'} · marcar pago</button>`}
        </td>
        <td><button class="remove-link" onclick="excluirDespesa('${d.id}')">remover</button></td>
      </tr>`;
    }).join('');
}

async function criarDespesa(e){
  e.preventDefault();
  const descricao = document.getElementById('dpDescricao').value.trim();
  const valor = document.getElementById('dpValor').value;
  const vencimento = document.getElementById('dpVencimento').value;
  if(!descricao || !valor || !vencimento) return;
  const resultado = await sb.from('despesas').insert({
    descricao,
    categoria: document.getElementById('dpCategoria').value.trim() || null,
    projeto_id: document.getElementById('dpProjeto').value || null,
    valor: parseValorBR(valor),
    vencimento,
  });
  if(checarErro(resultado, 'lançar despesa')) return;
  e.target.reset();
  toggleForm('formNovaDespesa', false);
  loadDespesas();
}

/* ===== Nova despesa: sócia, cartão parcelado e acerto ===== */
function escolherChipDespesa(grupo, btn){
  document.querySelectorAll('#'+grupo+' button').forEach(b => b.classList.toggle('on', b===btn));
  resumoNovaDespesa();
}
function chipDespesa(grupo, padrao){
  return document.querySelector('#'+grupo+' button.on')?.dataset.v || padrao;
}
function marcarChipDespesa(grupo, valor){
  document.querySelectorAll('#'+grupo+' button').forEach(b => b.classList.toggle('on', b.dataset.v===valor));
}
async function abrirNovaDespesa(){
  await preencherSelectProjetos('ndProjeto');
  document.getElementById('ndDescricao').value='';
  document.getElementById('ndValor').value='';
  document.getElementById('ndCategoria').value='';
  document.getElementById('ndParcelas').value=1;
  document.getElementById('ndVencimento').value=new Date().toISOString().slice(0,10);
  marcarChipDespesa('ndQuem','escritorio');
  marcarChipDespesa('ndForma','pix');
  marcarChipDespesa('ndDivisao','50');
  document.getElementById('modalDespesa').classList.remove('hidden');
  resumoNovaDespesa();
}
function fecharNovaDespesa(){ document.getElementById('modalDespesa').classList.add('hidden'); }
function resumoNovaDespesa(){
  const total=parseValorBR(document.getElementById('ndValor').value||'0')||0;
  const parcelas=Math.max(1, parseInt(document.getElementById('ndParcelas').value)||1);
  const quem=chipDespesa('ndQuem','escritorio');
  const divisao=parseInt(chipDespesa('ndDivisao','50'));
  const porParcela=total/parcelas;
  let texto = parcelas>1
    ? parcelas+' despesas de <b>'+fmtMoeda(porParcela)+'</b> entram no previsto do Financeiro.'
    : 'Uma despesa de <b>'+fmtMoeda(total)+'</b> entra no Financeiro.';
  if(quem!=='escritorio' && divisao>0){
    const outra = quem==='sabrina' ? 'Mirella' : 'Sabrina';
    const pagadora = quem==='sabrina' ? 'Sabrina' : 'Mirella';
    texto += '<br><b>'+fmtMoeda(porParcela*divisao/100)+'</b> por parcela a acertar: '+outra+' deve para '+pagadora+'.';
  }
  document.getElementById('ndResumo').innerHTML=texto;
}
async function salvarNovaDespesa(){
  const descricao=document.getElementById('ndDescricao').value.trim();
  const total=parseValorBR(document.getElementById('ndValor').value||'0')||0;
  const vencimento=document.getElementById('ndVencimento').value;
  if(!descricao || total<=0 || !vencimento){ alert('Preenche descrição, valor e vencimento.'); return; }
  const parcelas=Math.min(36, Math.max(1, parseInt(document.getElementById('ndParcelas').value)||1));
  const quem=chipDespesa('ndQuem','escritorio');
  const forma=chipDespesa('ndForma','pix');
  const divisao=parseInt(chipDespesa('ndDivisao','50'));
  const grupo='desp-'+Date.now();
  const base=new Date(vencimento+'T00:00:00');
  const linhas=[];
  let acumulado=0;
  for(let i=0;i<parcelas;i++){
    const valor = i===parcelas-1 ? Math.round((total-acumulado)*100)/100 : Math.round(total/parcelas*100)/100;
    acumulado+=valor;
    const venc=new Date(base); venc.setMonth(venc.getMonth()+i);
    linhas.push({
      descricao, categoria:document.getElementById('ndCategoria').value.trim()||null,
      projeto_id:document.getElementById('ndProjeto').value||null,
      valor, vencimento:venc.toISOString().slice(0,10),
      pago_por:quem, forma_pagamento:forma, grupo_parcelas:grupo,
      parcela_atual:i+1, parcelas_total:parcelas,
      valor_acerto: quem==='escritorio' ? 0 : Math.round(valor*divisao)/100,
      acerto_feito:false,
    });
  }
  const resultado=await sb.from('despesas').insert(linhas);
  if(checarErro(resultado,'lançar despesa')) return;
  fecharNovaDespesa();
  navigate('financeiro',{subaba:'despesas'});
}
function renderAcertoSocias(despesas){
  const el=document.getElementById('acertoSocias'); if(!el) return;
  const pendentes=(despesas||[]).filter(d=>d.pago_por && d.pago_por!=='escritorio' && Number(d.valor_acerto)>0 && !d.acerto_feito);
  const card=(nome,chave)=>{
    const lista=pendentes.filter(d=>d.pago_por===chave);
    const total=lista.reduce((s,d)=>s+Number(d.valor_acerto),0);
    return '<div class="card"><p class="label">A acertar com '+nome+'</p><p style="font-size:18px;font-weight:600;">'+fmtMoeda(total)+'</p>'
      + (lista.length ? '<p class="muted" style="margin:4px 0 10px;">'+lista.length+' parcela(s) pendente(s)</p><button class="btn-ghost" style="border:1px solid var(--line);border-radius:9px;font-size:12px;padding:8px 12px;" onclick="marcarAcertoFeito(\''+chave+'\')">Marcar acerto como feito</button>' : '<p class="muted" style="margin:4px 0 0;">Nada pendente</p>')
      + '</div>';
  };
  el.innerHTML=card('Sabrina','sabrina')+card('Mirella','mirella');
}
async function marcarAcertoFeito(quem){
  if(!confirm('Marcar como feito todo o acerto pendente com '+(quem==='sabrina'?'Sabrina':'Mirella')+'?')) return;
  const resultado=await sb.from('despesas').update({acerto_feito:true}).eq('pago_por',quem).eq('acerto_feito',false).gt('valor_acerto',0);
  if(checarErro(resultado,'marcar acerto')) return;
  loadDespesas();
}

async function marcarDespesaPaga(id){
  const resultado = await sb.from('despesas').update({ status:'pago' }).eq('id', id);
  if(checarErro(resultado, 'marcar despesa como paga')) return;
  loadDespesas();
}
async function excluirDespesa(id){
  await excluirComConfirmacao('despesas', id, 'essa despesa', () => loadDespesas());
}

/* ================= AMBIENTES + CHECKLIST POR AMBIENTE ================= */
async function adicionarAmbiente(e){
  e.preventDefault();
  const nome = document.getElementById('ambNome').value.trim();
  if(!nome) return;
  const resultado = await sb.from('ambientes').insert({ projeto_id: projetoAtualId, nome, ordem: (window._ambientesProjeto||[]).length });
  if(checarErro(resultado, 'adicionar ambiente')) return;
  e.target.reset();
  loadProjetoDetalhe(projetoAtualId);
}
async function excluirAmbiente(id){
  await excluirComConfirmacao('ambientes', id, 'esse ambiente (as tarefas que já estavam nele continuam existindo, só ficam sem ambiente vinculado)', () => loadProjetoDetalhe(projetoAtualId));
}

async function duplicarAmbiente(ambienteId, nomeAtual){
  const novoNome = prompt('Nome do novo ambiente:', `${nomeAtual} (cópia)`);
  if(!novoNome || !novoNome.trim()) return;

  const { data: novoAmbiente, error: erroAmb } = await sb.from('ambientes')
    .insert({ projeto_id: projetoAtualId, nome: novoNome.trim(), ordem: (window._ambientesProjeto||[]).length })
    .select('id').single();
  if(checarErro({ error: erroAmb }, 'duplicar ambiente')) return;

  // Pega o checklist inteiro do ambiente original (em todas as etapas) e recria no novo,
  // zerado (pendente), já que é um ambiente novo.
  const s43 = await temSchema43();
  const { data: itensOrigem } = await sb.from('tarefas').select('id, titulo, etapa_id' + (s43 ? ', cartao, observacao, terceirizado, tarefa_itens(texto, ordem)' : '')).eq('ambiente_id', ambienteId).eq('arquivada', false);
  if(itensOrigem && itensOrigem.length > 0){
    const resultado = await sb.from('tarefas').insert(itensOrigem.map(item => ({
      projeto_id: projetoAtualId,
      etapa_id: item.etapa_id,
      ambiente_id: novoAmbiente.id,
      titulo: item.titulo,
      ...(s43 ? { cartao: !!item.cartao, observacao: item.observacao || null, terceirizado: !!item.terceirizado } : {}),
    }))).select('id');
    if(checarErro(resultado, 'copiar checklist do ambiente')) return;
    // a lista de itens de dentro de cada cartão também vem junto (zerada)
    if(s43){
      const linhas = [];
      (resultado.data||[]).forEach((nova, i) => {
        (itensOrigem[i].tarefa_itens||[]).forEach(it => linhas.push({ tarefa_id: nova.id, texto: it.texto, ordem: it.ordem || 0 }));
      });
      if(linhas.length){
        const ri = await sb.from('tarefa_itens').insert(linhas);
        if(checarErro(ri, 'copiar itens dos cartões')) return;
      }
    }
  }

  loadProjetoDetalhe(projetoAtualId);
}

async function toggleChecklistItem(tarefaId, marcado){
  const resultado = await sb.from('tarefas').update({
    status: marcado ? 'concluida' : 'pendente',
    concluida_em: marcado ? new Date().toISOString() : null,
  }).eq('id', tarefaId);
  if(checarErro(resultado, 'atualizar checklist')) return;
  loadProjetoDetalhe(projetoAtualId);
  loadTarefas();
}

async function adicionarItemChecklist(e, etapaId, ambienteId){
  e.preventDefault();
  const input = e.target.querySelector('input');
  const titulo = input.value.trim();
  if(!titulo) return;
  const resultado = await sb.from('tarefas').insert({
    projeto_id: projetoAtualId,
    etapa_id: etapaId,
    ambiente_id: ambienteId || null,
    titulo,
  });
  if(checarErro(resultado, 'adicionar item ao checklist')) return;
  loadProjetoDetalhe(projetoAtualId);
  loadTarefas();
}

/* ================= MODAL DE EDIÇÃO ================= */
function abrirModal(html, opts){
  const el = document.getElementById('modalEditarConteudo');
  el.innerHTML = html;
  // Modais de formulário ficam melhor estreitos; um checklist com várias
  // salas precisa de mais largura pra não amontoar tudo. Passe {largo:true}
  // pros casos assim. {classe:'...'} acrescenta classes na caixa e {tipo:'pl'}
  // marca a janela (no celular, a do Planner abre como uma folha por baixo).
  el.className = 'modal-box' + (opts && opts.largo ? ' modal-box-largo' : '') + (opts && opts.classe ? ' ' + opts.classe : '');
  const overlay = document.getElementById('modalEditar');
  overlay.dataset.tipo = (opts && opts.tipo) || '';
  overlay.classList.remove('hidden');
}
function fecharModalEditar(){
  document.getElementById('modalEditar').classList.add('hidden');
  const el = document.getElementById('modalEditarConteudo');
  el.innerHTML = '';
  el.className = 'modal-box';
  document.getElementById('modalEditar').dataset.tipo = '';
  window._cartao = null;
  // A janela do cartão salva sozinha; ao fechar, atualiza as outras telas (progresso, Kanban geral)
  if(window._cartaoAlterado){ window._cartaoAlterado = false; recarregarAposEdicao(); }
}
function recarregarAposEdicao(){
  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
  loadTarefas();
}

/* ---- Renomear projeto (depois de criado) ---- */
function abrirModalRenomearProjeto(){
  if(!projetoAtualId) return;
  const nomeAtual = document.getElementById('pdNome').textContent;
  abrirModal(`
    <p class="label" style="margin-bottom:14px;">Renomear projeto</p>
    <form onsubmit="salvarNomeProjeto(event)">
      <input id="edProjNome" required value="${esc(nomeAtual)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:14px;" />
      <div class="form-actions">
        <button type="submit" class="btn">Salvar</button>
        <button type="button" class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
      </div>
    </form>
  `);
  setTimeout(() => { const i = document.getElementById('edProjNome'); if(i){ i.focus(); i.select(); } }, 50);
}
async function salvarNomeProjeto(e){
  e.preventDefault();
  const nome = document.getElementById('edProjNome').value.trim();
  if(!nome) return;
  const resultado = await sb.from('projetos').update({ nome }).eq('id', projetoAtualId);
  if(checarErro(resultado, 'renomear projeto')) return;
  fecharModalEditar();
  loadProjetoDetalhe(projetoAtualId);
}

/* ---- Editar tarefa: janela do cartão (ver quadro de tarefas acima) ---- */
async function adicionarComentarioTarefa(e, tarefaId){
  e.preventDefault();
  const autor = document.getElementById('comAutor').value.trim();
  const texto = document.getElementById('comTexto').value.trim();
  if(!autor || !texto) return;
  localStorage.setItem('sami_nome_recado', autor);
  const resultado = await sb.from('tarefa_comentarios').insert({ tarefa_id: tarefaId, autor_nome: autor, texto });
  if(checarErro(resultado, 'comentar')) return;
  abrirModalEditarTarefa(tarefaId);
}

/* ---- Editar etapa ---- */
async function abrirModalEditarEtapa(etapaId){
  const [{ data: etapa }, { data: equipe }, { data: etapasProjeto }] = await Promise.all([
    sb.from('etapas').select('*').eq('id', etapaId).single(),
    sb.from('equipe').select('id,nome').eq('ativo', true).order('nome'),
    sb.from('etapas').select('id,nome').eq('projeto_id', projetoAtualId),
  ]);
  if(!etapa) return;

  abrirModal(`
    <p class="label" style="margin-bottom:14px;">Editar etapa</p>
    <form onsubmit="salvarEdicaoEtapa(event,'${etapaId}')">
      <input id="edEtNome" required value="${esc(etapa.nome)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <input id="edEtDataInicio" type="date" value="${etapa.data_inicio||''}" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" title="Início" />
        <input id="edEtDataFim" type="date" value="${etapa.data_fim||''}" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" title="Fim" />
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <select id="edEtResponsavel" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;">
          <option value="">Sem responsável</option>
          ${(equipe||[]).map(m => `<option value="${m.id}" ${m.id===etapa.responsavel_id?'selected':''}>${esc(m.nome)}</option>`).join('')}
        </select>
        <select id="edEtPrioridade" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;">
          <option value="baixa" ${etapa.prioridade==='baixa'?'selected':''}>Prioridade baixa</option>
          <option value="media" ${etapa.prioridade==='media'?'selected':''}>Prioridade média</option>
          <option value="alta" ${etapa.prioridade==='alta'?'selected':''}>Prioridade alta</option>
        </select>
      </div>
      <select id="edEtBloqueadaPor" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;">
        <option value="">Não depende de outra etapa</option>
        ${(etapasProjeto||[]).filter(e=>e.id!==etapaId).map(e => `<option value="${e.id}" ${e.id===etapa.bloqueado_por?'selected':''}>${esc(e.nome)}</option>`).join('')}
      </select>
      <label class="mono" style="font-size:12px;text-transform:uppercase;color:var(--graphite);">Horas estimadas</label>
      <input id="edEtHorasProjetadas" value="${etapa.horas_projetadas || ''}" placeholder="ex: 32" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
      <textarea id="edEtResumo" rows="2" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:16px;">${esc(etapa.resumo||'')}</textarea>
      <div class="form-actions">
        <button type="submit" class="btn">Salvar</button>
        <button type="button" class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
      </div>
    </form>
  `);
}

async function salvarEdicaoEtapa(e, etapaId){
  e.preventDefault();
  // 1.5 — não deixa salvar a etapa com o fim antes do início.
  const edInicio = document.getElementById('edEtDataInicio').value || null;
  const edFim = document.getElementById('edEtDataFim').value || null;
  if(fimAntesDoInicio(edInicio, edFim)){ alert('A data de fim da etapa não pode ser anterior à data de início.'); return; }
  const resultado = await sb.from('etapas').update({
    nome: document.getElementById('edEtNome').value.trim(),
    data_inicio: edInicio,
    data_fim: edFim,
    responsavel_id: document.getElementById('edEtResponsavel').value || null,
    prioridade: document.getElementById('edEtPrioridade').value,
    bloqueado_por: document.getElementById('edEtBloqueadaPor').value || null,
    resumo: document.getElementById('edEtResumo').value.trim() || null,
    horas_projetadas: document.getElementById('edEtHorasProjetadas').value.trim() ? parseValorBR(document.getElementById('edEtHorasProjetadas').value) : null,
  }).eq('id', etapaId);
  if(checarErro(resultado, 'editar etapa')) return;
  fecharModalEditar();
  loadProjetoDetalhe(projetoAtualId);
}

/* ================= DUPLICAR PROJETO (modelo/template) ================= */
async function duplicarEstruturaProjeto(origemId, destinoId){
  const [{ data: ambientesOrigem }, { data: etapasOrigem }] = await Promise.all([
    sb.from('ambientes').select('*').eq('projeto_id', origemId),
    sb.from('etapas').select('*').eq('projeto_id', origemId),
  ]);

  // Ambientes: recria e guarda o mapa id-antigo -> id-novo
  const mapaAmbientes = new Map();
  for(const amb of (ambientesOrigem||[])){
    const { data: novoAmb } = await sb.from('ambientes').insert({
      projeto_id: destinoId, nome: amb.nome, ordem: amb.ordem,
    }).select('id').single();
    if(novoAmb) mapaAmbientes.set(amb.id, novoAmb.id);
  }

  // Etapas: recria zeradas (sem datas/status/termo), guarda o mapa pra depois religar as dependências
  const mapaEtapas = new Map();
  for(const et of (etapasOrigem||[])){
    const { data: novaEt } = await sb.from('etapas').insert({
      projeto_id: destinoId,
      nome: et.nome,
      ordem: et.ordem,
      prioridade: et.prioridade,
      resumo: et.resumo,
      tarefas_modelo: et.tarefas_modelo,
      responsavel_id: et.responsavel_id,
    }).select('id').single();
    if(novaEt) mapaEtapas.set(et.id, novaEt.id);
  }
  // Segunda passada: religa "depende de" usando os novos ids
  for(const et of (etapasOrigem||[])){
    if(et.bloqueado_por && mapaEtapas.has(et.id) && mapaEtapas.has(et.bloqueado_por)){
      await sb.from('etapas').update({ bloqueado_por: mapaEtapas.get(et.bloqueado_por) }).eq('id', mapaEtapas.get(et.id));
    }
  }
}

async function duplicarProjetoAtual(){
  const nomeAtual = dadosProjetoAtual?.nome || '';
  const novoNome = prompt('Nome do novo projeto:', `${nomeAtual} (cópia)`);
  if(!novoNome || !novoNome.trim()) return;

  const { data: novoProjeto, error: erroProjeto } = await sb.from('projetos')
    .insert({ nome: novoNome.trim() })
    .select('id').single();
  if(checarErro({ error: erroProjeto }, 'duplicar projeto')) return;

  await duplicarEstruturaProjeto(projetoAtualId, novoProjeto.id);
  navigate('projeto-detalhe', { projetoId: novoProjeto.id });
}

/* ================= CHECKLIST DE REVISÃO — PROJETO EXECUTIVO ================= */
const CHECKLIST_REVISAO_TEMPLATE = [
  ['01 · Planta de Reforma', null, [
    'Medidas conferem com o levantamento.',
    'Todas as paredes existentes representadas.',
    'Esquadrias conferem com o levantamento.',
    'Níveis existentes conferem.',
    'Pé-direito confere.',
    'Todos os elementos a demolir estão indicados.',
    'Não existem demolições faltantes.',
    'Não existem demolições desnecessárias.',
    'Pisos a remover identificados.',
    'Revestimentos a remover identificados.',
    'Forros a remover identificados.',
    'Novas alvenarias dimensionadas e identificadas.',
  ]],
  ['02 · Forro de Gesso e Luminotécnica', 'Forro de gesso', [
    'Todos os rebaixos possuem cotas.', 'Altura do forro indicada.', 'Tabicas dimensionadas.',
    'Cortineiros dimensionados.', 'Sancas corretamente representadas.', 'Detalhes compatíveis com vistas.',
    'Compatível com marcenaria.', 'Compatível com ar-condicionado.',
  ]],
  ['02 · Forro de Gesso e Luminotécnica', 'Luminotécnica', [
    'Todos os pontos possuem código.', 'Quantidade de luminárias confere.', 'Tipo de luminária correto.',
    'Temperatura de cor informada.', 'Potência informada.', 'Modelo especificado.',
    'Distâncias entre luminárias conferidas.', 'Eixos de instalação conferidos.', 'Pendentes centralizados.',
    'Perfis de LED cotados.', 'Fitas de LED especificadas.',
  ]],
  ['02 · Forro de Gesso e Luminotécnica', 'Circuitos', [
    'Todos os circuitos identificados.', 'Circuitos numerados corretamente.',
    'Interruptores compatíveis com os circuitos.', 'Acionamentos conferidos.',
    'Circuitos iguais nas vistas.', 'Circuitos iguais na planta elétrica.',
  ]],
  ['03 · Planta Elétrica', 'Tomadas', [
    'Quantidade de tomadas suficiente.', 'Alturas das tomadas informadas.', 'Distâncias conferidas.',
    'Tomadas compatíveis com marcenaria e layout.', 'Tomadas especiais identificadas (20A, 10A etc.).',
    'Tomadas 20A identificadas.', 'Não há tomadas atrás de portas.',
  ]],
  ['03 · Planta Elétrica', 'Interruptores', [
    'Alturas informadas.', 'Número de teclas indicado.', 'Acionamentos corretos.',
    'Compatíveis com os circuitos.', 'Não há interruptores atrás de portas.', 'Localização compatível com o layout.',
  ]],
  ['03 · Planta Elétrica', 'Pontos especiais', [
    'Ponto de internet indicado.', 'Ponto de TV indicado.', 'Interfone indicado.',
    'Infra para ar-condicionado indicada.', 'Eletrocalha indicada quando necessário.',
    'Infra de automação (quando houver).', 'Carregadores USB (quando houver).',
  ]],
  ['03 · Planta Elétrica', 'Compatibilização', [
    'Nenhuma tomada atrás de marcenaria.', 'Nenhuma tomada atrás de espelhos ou quadros.',
    'Alturas compatíveis em todas as vistas.', 'Circuitos compatíveis com luminotécnica.',
    'Compatível com equipamentos.', 'Compatível com layout.',
  ]],
  ['03 · Planta Elétrica', 'Alimentações', [
    'Alimentação de equipamentos especiais indicada.',
    'Potências / cargas especiais identificadas quando necessárias.',
    'Pontos de bancada conferidos com equipamentos.',
    'Infraestrutura prevista para futuras instalações relevantes.',
  ]],
  ['03 · Planta Elétrica', 'Conferência documental', [
    'Legenda elétrica atualizada.', 'Quadro / identificação de circuitos atualizados.',
    'Simbologia padronizada.', 'Notas e observações conferidas.',
  ]],
  ['04 · Marcenaria', 'Compatibilização', [
    'Medidas gerais conferidas.', 'Compatível com layout.', 'Compatível com elétrica.',
    'Compatível com marmoraria.', 'Compatível com equipamentos.',
  ]],
  ['04 · Marcenaria', 'Detalhamento', [
    'Folgas de portas e gavetas.', 'Ferragens especificadas.', 'MDF especificado.',
    'Acabamentos conferidos.', 'Nichos cotados.', 'Torre quente conferida.',
    'Painéis detalhados.', 'Rodapés da marcenaria.',
  ]],
  ['05 · Marmoraria', null, [
    'Bancadas conferidas.', 'Espessuras.', 'Saia.', 'Frontão.', 'Rodabanca.', 'Cubas.',
    'Recortes.', 'Cooktop.', 'Torre de tomadas.', 'Acabamentos chanfrados.',
    'Conferência com manual dos equipamentos.', 'Encontros e emendas detalhados.',
  ]],
  ['06 · Revestimentos', 'Paginação', [
    'Início do assentamento.', 'Sentido das peças.', 'Junta.', 'Rejunte.', 'Perfis metálicos.',
    'Soleiras.', 'Escadas.', 'Continuidade entre ambientes.', 'Compatibilidade com vistas.',
  ]],
  ['06 · Revestimentos', 'Conferência adicional', [
    'Peças especiais identificadas.', 'Encontros entre materiais definidos.',
    'Recortes relevantes indicados.', 'Espessuras consideradas nos encontros.',
    'Áreas molhadas com caimentos / ralos compatíveis.', 'Compatibilidade com portas e esquadrias.',
  ]],
  ['07 · Pintura', null, [
    'Cores definidas.', 'Marcas especificadas.', 'Acabamento informado.',
    'Teste de tinta realizado / validado.', 'Áreas identificadas.', 'Compatibilidade com memorial.',
    'Transições entre cores / materiais definidas.',
  ]],
  ['08 · Rodapés', null, [
    'Modelo definido.', 'Altura informada.', 'Material especificado.',
    'Quantitativos conferidos.', 'Encontros detalhados.', 'Compatibilidade com portas.',
  ]],
  ['09 · Equipamentos e Metais', 'Equipamentos', [
    'Equipamentos especificados.', 'Medidas conferidas.', 'Marca informada.',
    'Modelo definido.', 'Cor / acabamento informado.', 'Compatibilidade com marcenaria.',
  ]],
  ['09 · Equipamentos e Metais', 'Compatibilização', [
    'Compatibilidade com marmoraria.', 'Louças especificadas.', 'Metais especificados.',
    'Pontos hidráulicos compatíveis.', 'Manuais dos equipamentos considerados.',
    'Folgas / acessos para manutenção conferidos.',
  ]],
  ['10 · Vistas Técnicas', null, [
    'Todas as vistas presentes.', 'Cotas verificadas.', 'Alturas verificadas.',
    'Elétrica representada.', 'Marcenaria representada.', 'Revestimentos representados.',
    'Compatibilidade com planta.', 'Detalhes construtivos relevantes representados.',
  ]],
  ['11 · Controle de Documentos', null, [
    'Planta de reforma', 'Forro / luminotécnica', 'Planta elétrica',
    'Marcenaria / marmoraria', 'Revestimentos / pintura / rodapés',
  ]],
  ['12 · Compatibilização Final', 'Entre disciplinas', [
    'Planta × Vistas', 'Planta × Marcenaria', 'Planta × Marmoraria',
    'Planta × Elétrica', 'Planta × Gesso', 'Planta × Revestimentos',
  ]],
  ['12 · Compatibilização Final', 'Conferência geral', [
    'Equipamentos cabem nos nichos.', 'Todas as cotas conferem.', 'Todas as alturas conferem.',
    'Quantitativos conferem.', 'Legendas conferem.', 'PDF revisado.', 'Pronto para envio.',
  ]],
];

const STATUS_REV_LABEL = { em_revisao: 'Em revisão', aprovado: 'Aprovado', corrigir: 'Corrigir pendências' };
const STATUS_REV_COR = { em_revisao: 'var(--clay)', aprovado: 'var(--sage)', corrigir: 'var(--alert)' };

async function loadChecklistRevisao(){
  const cont = document.getElementById('checklistRevisaoConteudo');
  cont.innerHTML = '<p class="muted">Carregando...</p>';

  const { data: revisoes } = await sb.from('checklist_revisao').select('*').eq('projeto_id', projetoAtualId).order('numero', { ascending: false });

  if(!revisoes || revisoes.length===0){
    cont.innerHTML = `
      <div class="card" style="max-width:560px;">
        <p class="label">Checklist Executivo</p>
        <p class="muted" style="margin-top:0;">Conferência completa antes de fechar o PDF do Projeto Executivo — planta, elétrica, marcenaria, marmoraria, revestimentos e compatibilização final. Cada item se marca como OK, AJ (precisa ajuste) ou N/A.</p>
        <button class="btn" onclick="iniciarNovaRevisaoChecklist()">+ Iniciar 1ª revisão</button>
      </div>`;
    return;
  }

  const atual = revisoes[0];
  const historico = revisoes.slice(1);

  const [{ data: itens }, { data: obs }] = await Promise.all([
    sb.from('checklist_revisao_itens').select('*').eq('checklist_id', atual.id).order('ordem'),
    sb.from('checklist_revisao_obs').select('*').eq('checklist_id', atual.id),
  ]);

  const obsMap = new Map((obs||[]).map(o => [o.secao, o]));
  const secoes = [...new Set(CHECKLIST_REVISAO_TEMPLATE.map(t => t[0]))];

  const corpoSecoes = secoes.map(secao => {
    const itensDaSecao = (itens||[]).filter(i => i.secao === secao);
    const subgrupos = [...new Set(itensDaSecao.map(i => i.subgrupo || '_'))];
    const obsSecao = obsMap.get(secao);
    return `<div class="rev-secao">
      <p class="rev-secao-titulo">${esc(secao)}</p>
      ${subgrupos.map(sg => `
        ${sg!=='_' ? `<p class="rev-subgrupo-titulo">${esc(sg)}</p>` : ''}
        ${itensDaSecao.filter(i => (i.subgrupo||'_')===sg).map(i => `
          <div class="rev-item">
            <span class="rev-item-text">${esc(i.item)}</span>
            <div class="rev-toggle">
              <button class="rt ${i.status==='ok'?'on-ok':''}" onclick="setStatusItemRevisao('${i.id}','ok')">OK</button>
              <button class="rt ${i.status==='aj'?'on-aj':''}" onclick="setStatusItemRevisao('${i.id}','aj')">AJ</button>
              <button class="rt ${i.status==='na'?'on-na':''}" onclick="setStatusItemRevisao('${i.id}','na')">N/A</button>
            </div>
          </div>`).join('')}
      `).join('')}
      <textarea class="rev-obs" rows="2" placeholder="Observações / pendências dessa seção" onblur="salvarObsRevisao('${atual.id}','${secao.replace(/'/g,"\\'")}',this.value)">${esc(obsSecao?.texto || '')}</textarea>
    </div>`;
  }).join('');

  cont.innerHTML = `
    <div class="rev-header-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;margin-bottom:12px;">
        <div>
          <p class="label" style="margin:0;">Revisão nº ${atual.numero}</p>
          <p class="muted" style="margin:2px 0 0;">Checklist de revisão do Projeto Executivo</p>
        </div>
        <button class="btn-ghost" style="border:1px solid var(--line);border-radius:9px;font-size:12px;" onclick="iniciarNovaRevisaoChecklist()">+ Nova revisão</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;">
        <div>
          <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Revisado por</label>
          <input value="${esc(atual.revisado_por||'')}" onblur="atualizarCabecalhoRevisao('${atual.id}',this.value,null,null)" style="width:100%;border:1px solid var(--line);border-radius:8px;padding:7px 9px;font-size:12.5px;" />
        </div>
        <div>
          <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Data</label>
          <input type="date" value="${atual.data_revisao||''}" onchange="atualizarCabecalhoRevisao('${atual.id}',null,this.value,null)" style="width:100%;border:1px solid var(--line);border-radius:8px;padding:7px 9px;font-size:12.5px;" />
        </div>
        <div>
          <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Status</label>
          <select onchange="atualizarCabecalhoRevisao('${atual.id}',null,null,this.value)" style="width:100%;border:1px solid ${STATUS_REV_COR[atual.status_geral]};color:${STATUS_REV_COR[atual.status_geral]};border-radius:8px;padding:7px 9px;font-size:12.5px;">
            ${Object.entries(STATUS_REV_LABEL).map(([v,l]) => `<option value="${v}" ${v===atual.status_geral?'selected':''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>

    ${corpoSecoes}

    ${historico.length>0 ? `
      <div class="card" style="margin-top:24px;">
        <p class="label">Histórico de revisões anteriores</p>
        ${historico.map(h => `
          <div class="rev-hist-row">
            <span>Rev. ${h.numero} — ${esc(h.revisado_por||'—')}</span>
            <span>${h.data_revisao ? fmtDataBR(h.data_revisao) : '—'}</span>
            <span style="color:${STATUS_REV_COR[h.status_geral]};">${STATUS_REV_LABEL[h.status_geral]}</span>
          </div>`).join('')}
      </div>` : ''}
  `;
}

async function iniciarNovaRevisaoChecklist(){
  const { data: revisoesExistentes } = await sb.from('checklist_revisao').select('numero').eq('projeto_id', projetoAtualId).order('numero', { ascending: false }).limit(1);
  const proximoNumero = revisoesExistentes && revisoesExistentes.length>0 ? revisoesExistentes[0].numero + 1 : 1;

  const { data: novaRevisao, error } = await sb.from('checklist_revisao').insert({
    projeto_id: projetoAtualId, numero: proximoNumero,
  }).select('id').single();
  if(checarErro({ error }, 'iniciar revisão')) return;

  let ordem = 0;
  const todosItens = [];
  const secoesUnicas = new Set();
  CHECKLIST_REVISAO_TEMPLATE.forEach(([secao, subgrupo, itens]) => {
    secoesUnicas.add(secao);
    itens.forEach(item => {
      todosItens.push({ checklist_id: novaRevisao.id, secao, subgrupo, item, ordem: ordem++ });
    });
  });
  await sb.from('checklist_revisao_itens').insert(todosItens);
  await sb.from('checklist_revisao_obs').insert(Array.from(secoesUnicas).map(secao => ({ checklist_id: novaRevisao.id, secao, texto: '' })));

  loadChecklistRevisao();
}

async function setStatusItemRevisao(itemId, status){
  const r = await sb.from('checklist_revisao_itens').update({ status }).eq('id', itemId);
  if(checarErro(r, 'marcar item do checklist')) return;
  loadChecklistRevisao();
}

async function salvarObsRevisao(checklistId, secao, texto){
  const { data: existente } = await sb.from('checklist_revisao_obs').select('id').eq('checklist_id', checklistId).eq('secao', secao).maybeSingle();
  if(existente){
    await sb.from('checklist_revisao_obs').update({ texto }).eq('id', existente.id);
  } else {
    await sb.from('checklist_revisao_obs').insert({ checklist_id: checklistId, secao, texto });
  }
}

async function atualizarCabecalhoRevisao(checklistId, revisadoPor, dataRevisao, statusGeral){
  const atualizacao = {};
  if(revisadoPor!==null) atualizacao.revisado_por = revisadoPor.trim() || null;
  if(dataRevisao!==null) atualizacao.data_revisao = dataRevisao || null;
  if(statusGeral!==null) atualizacao.status_geral = statusGeral;
  const r = await sb.from('checklist_revisao').update(atualizacao).eq('id', checklistId);
  if(checarErro(r, 'atualizar revisão')) return;
  if(statusGeral!==null) loadChecklistRevisao();
}

/* ================= APROVAÇÕES DO CLIENTE (via portal) ================= */
const TIPO_APROVACAO_LABEL = { briefing:'Briefing', estudo_preliminar:'Estudo Preliminar', executivo:'Projeto Executivo', imagens_3d:'Imagens 3D', dados_contrato:'Dados para o contrato', termo_anteprojeto:'Termo de Anteprojeto', termo_finalizacao:'Termo de Finalização', aditivo:'Aditivo', outro:'Outro' };
const STATUS_APROVACAO_LABEL = { pendente:'Aguardando cliente', aprovado:'Aprovado', alteracoes:'Ajustes solicitados' };
const STATUS_APROVACAO_COR = { pendente:'var(--clay)', aprovado:'var(--sage)', alteracoes:'var(--alert)' };

function ajustarTituloAprovacao(){
  const tipo = document.getElementById('apTipo').value;
  const campoTitulo = document.getElementById('apTitulo');
  document.getElementById('blocoAditivo')?.classList.toggle('hidden', tipo !== 'aditivo');
  const padroes = Object.values(TIPO_APROVACAO_LABEL).map(l => `Aprovação — ${l}`).concat(['Aditivo ao projeto']);
  if(!campoTitulo.value.trim() || padroes.includes(campoTitulo.value)){
    campoTitulo.value = tipo === 'aditivo' ? 'Aditivo ao projeto' : `Aprovação — ${TIPO_APROVACAO_LABEL[tipo]}`;
  }
}

async function loadGaleria3D(){
  const cont = document.getElementById('blocoGaleria3D');
  const { data: aprovacoes3d } = await sb
    .from('aprovacoes_cliente')
    .select('id,titulo,data_resposta,aprovacao_imagens(url)')
    .eq('projeto_id', projetoAtualId)
    .eq('tipo', 'imagens_3d')
    .order('criado_em', { ascending: false });

  const imagens = [];
  (aprovacoes3d||[]).forEach(a => {
    (a.aprovacao_imagens||[]).forEach(img => imagens.push({ url: img.url, titulo: a.titulo }));
  });

  if(imagens.length===0){ cont.innerHTML = ''; return; }

  cont.innerHTML = `
    <div class="card" style="margin-bottom:20px;">
      <p class="label" style="margin-bottom:12px;">Galeria de Imagens 3D <span class="muted" style="font-weight:400;">(${imagens.length})</span></p>
      <div class="galeria3d-grid">
        ${imagens.map(img => `
          <div class="galeria3d-item" style="background-image:url('${esc(img.url)}');" onclick="window.open('${esc(img.url)}','_blank')">
            <span>${esc(img.titulo)}</span>
          </div>`).join('')}
      </div>
    </div>`;
}

async function loadAprovacoes(){
  const [{ data: aprovacoes }, { data: etapas }] = await Promise.all([
    sb.from('aprovacoes_cliente').select('id,tipo,titulo,descricao,status,comentario_cliente,data_resposta,criado_em,visto_pela_equipe,etapa_id,eh_checklist,aditivo_valor,aditivo_prazo_dias,aditivo_pagamento,aditivo_parcela_gerada_em,dados_nome,dados_cpf,dados_rg,dados_nascimento,dados_estado_civil,dados_profissao,dados_endereco,dados_telefones,dados_email,dados_forma_pagamento,dados_conjuge_nome,dados_conjuge_nascimento,dados_conjuge_profissao,dados_conjuge_telefones,dados_conjuge_email,dados_obra_endereco,dados_zelador_nome,dados_zelador_contato,dados_sindico_nome,dados_sindico_contato,etapas(nome),aprovacao_imagens(url),aprovacao_checklist_itens(id,item,marcado)').eq('projeto_id', projetoAtualId).order('criado_em', { ascending: false }),
    sb.from('etapas').select('id,nome').eq('projeto_id', projetoAtualId),
  ]);

  document.getElementById('apEtapa').innerHTML = '<option value="">Sem etapa vinculada</option>' +
    (etapas||[]).map(et => `<option value="${et.id}">${esc(et.nome)}</option>`).join('');

  // Abrir essa aba já conta como "a equipe viu" as respostas do cliente
  const naoVistas = (aprovacoes||[]).filter(a => a.status!=='pendente' && !a.visto_pela_equipe);
  if(naoVistas.length > 0){
    await sb.from('aprovacoes_cliente').update({ visto_pela_equipe: true }).in('id', naoVistas.map(a => a.id));
  }

  const aditivosAprovados = (aprovacoes || []).filter(a => a.tipo === 'aditivo' && a.status === 'aprovado');
  const resumoAd = document.getElementById('resumoAditivos');
  if(resumoAd){
    resumoAd.innerHTML = aditivosAprovados.length === 0 ? '' : `
      <div class="card" style="margin-bottom:16px;border-left:3px solid var(--terracotta);">
        <p class="label" style="margin:0 0 4px;">Aditivos aprovados</p>
        <p style="margin:0;font-size:13.5px;">${aditivosAprovados.length} ${aditivosAprovados.length === 1 ? 'aditivo' : 'aditivos'} · <b>${fmtMoeda(aditivosAprovados.reduce((soma,a) => soma + Number(a.aditivo_valor || 0), 0))}</b> · ${aditivosAprovados.reduce((soma,a) => soma + Number(a.aditivo_prazo_dias || 0), 0)} dias úteis extras</p>
      </div>`;
  }

  const cont = document.getElementById('listaAprovacoes');
  if(!aprovacoes || aprovacoes.length===0){
    cont.innerHTML = '<p class="muted">Nenhuma aprovação pedida ainda.</p>';
    return;
  }
  cont.innerHTML = aprovacoes.map(a => {
    const itensChecklist = a.aprovacao_checklist_itens || [];
    const marcados = itensChecklist.filter(i => i.marcado).length;
    return `
    <div class="task-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
        <div>
          <span class="badge line">${TIPO_APROVACAO_LABEL[a.tipo]}</span>
          ${a.eh_checklist ? '<span class="badge clay">Checklist</span>' : ''}
          ${a.etapas?.nome ? `<span class="badge line">${esc(a.etapas.nome)}</span>` : ''}
          <p style="font-size:14px;font-weight:500;margin:6px 0 0;">${esc(a.titulo)}</p>
        </div>
        <button class="remove-link" onclick="excluirAprovacao('${a.id}')">remover</button>
      </div>
      ${a.descricao ? `<p style="font-size:12.5px;color:var(--graphite);margin:6px 0;white-space:pre-wrap;">${esc(a.descricao)}</p>` : ''}
      ${(a.aprovacao_imagens||[]).length>0 ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;">${a.aprovacao_imagens.map(img => `<div class="proj-thumb" style="width:70px;height:70px;background-image:url('${esc(img.url)}');margin:0;"></div>`).join('')}</div>` : ''}
      ${a.tipo==='aditivo' ? `
        <div style="background:var(--paper);border-radius:9px;padding:10px;margin:8px 0;">
          <p style="font-size:13px;margin:0;"><b>Valor:</b> ${a.aditivo_valor ? fmtMoeda(a.aditivo_valor) : '—'}${a.aditivo_prazo_dias ? ` · <b>Prazo extra:</b> ${a.aditivo_prazo_dias} dias úteis` : ''}</p>
          ${a.aditivo_pagamento ? `<p style="font-size:12.5px;margin:3px 0 0;color:var(--graphite);">Pagamento: ${esc(a.aditivo_pagamento)}</p>` : ''}
          ${a.status==='aprovado' && a.aditivo_valor && !a.aditivo_parcela_gerada_em ? `<button type="button" class="btn" style="margin-top:10px;padding:8px 12px;" onclick="gerarParcelaAditivo('${a.id}')">Gerar parcela no Financeiro</button>` : ''}
          ${a.aditivo_parcela_gerada_em ? `<p class="muted" style="font-size:11.5px;margin:8px 0 0;">Parcela gerada no Financeiro em ${fmtDataBR(a.aditivo_parcela_gerada_em.slice(0,10))}.</p>` : ''}
        </div>
      ` : ''}
      ${a.eh_checklist ? `
        <div style="margin-top:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <p class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);margin:0;">Respondidos pelo cliente: ${marcados}/${itensChecklist.length}</p>
            <button class="btn-ghost" style="font-size:11.5px;padding:0;" onclick="imprimirChecklistAprovacao('${a.id}')">ver / imprimir</button>
          </div>
          ${itensChecklist.map(i => `<p style="font-size:12.5px;margin:2px 0;color:${i.marcado?'var(--sage)':'var(--graphite)'};">${i.marcado?'✓':'○'} ${esc(i.item)}${i.resposta_opcao ? ` — <b>${esc(i.resposta_opcao)}</b>` : ''}</p>`).join('')}
        </div>
      ` : a.tipo==='dados_contrato' ? `
        <div style="margin-top:8px;">
          ${a.status==='pendente'
            ? '<p class="muted" style="font-size:12.5px;">Aguardando o cliente preencher pelo link dele.</p>'
            : `<div style="background:var(--paper);border-radius:9px;padding:10px;">
                <p style="font-size:13px;margin:0 0 4px;"><b>${esc(a.dados_nome||'')}</b></p>
                <p style="font-size:12.5px;margin:0;color:var(--graphite);">CPF: ${esc(a.dados_cpf||'—')} · RG: ${esc(a.dados_rg||'—')}${a.dados_nascimento?` · Nasc. ${fmtDataBR(a.dados_nascimento)}`:''}</p>
                ${(a.dados_profissao || a.dados_estado_civil) ? `<p style="font-size:12.5px;margin:2px 0 0;color:var(--graphite);">${[a.dados_profissao, a.dados_estado_civil].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
                ${a.dados_endereco ? `<p style="font-size:12.5px;margin:2px 0 0;color:var(--graphite);">${esc(a.dados_endereco)}</p>` : ''}
                ${(a.dados_telefones || a.dados_email) ? `<p style="font-size:12.5px;margin:2px 0 0;color:var(--graphite);">${[a.dados_telefones, a.dados_email].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
                ${a.dados_forma_pagamento ? `<p style="font-size:12.5px;margin:2px 0 0;color:var(--graphite);">Pagamento: ${esc(a.dados_forma_pagamento)}</p>` : ''}
                ${a.dados_conjuge_nome ? `<p style="font-size:12.5px;margin:6px 0 0;"><b>Cônjuge:</b> ${esc(a.dados_conjuge_nome)}${a.dados_conjuge_profissao?` · ${esc(a.dados_conjuge_profissao)}`:''}</p>` : ''}
                ${(a.dados_obra_endereco || a.dados_zelador_nome || a.dados_sindico_nome) ? `<p style="font-size:12.5px;margin:6px 0 0;"><b>Obra:</b> ${[a.dados_obra_endereco, a.dados_zelador_nome?`zelador: ${a.dados_zelador_nome}`:'', a.dados_sindico_nome?`síndico: ${a.dados_sindico_nome}`:''].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
                <p class="muted" style="font-size:11px;margin:6px 0 0;">Já atualizado automaticamente no cadastro do cliente.</p>
              </div>`}
        </div>
      ` : `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
          <span class="pill" style="color:${STATUS_APROVACAO_COR[a.status]};border-color:${STATUS_APROVACAO_COR[a.status]};">${STATUS_APROVACAO_LABEL[a.status]}</span>
          ${a.status==='pendente' ? `<button class="btn-ghost" style="font-size:12px;color:var(--sage);padding:0;" onclick="marcarAprovacaoManual('${a.id}')">marcar aprovado manualmente</button>` : ''}
        </div>
        ${a.comentario_cliente ? `<div style="background:var(--paper);border-radius:9px;padding:8px 10px;margin-top:8px;"><p class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);margin:0 0 3px;">Comentário do cliente</p><p style="font-size:12.5px;margin:0;">${esc(a.comentario_cliente)}</p></div>` : ''}
      `}
    </div>`;
  }).join('');
}

async function uploadImagemAprovacao(file){
  const ext = file.name.split('.').pop();
  const nomeArquivo = `${crypto.randomUUID ? crypto.randomUUID() : Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await sb.storage.from('aprovacoes-imagens').upload(nomeArquivo, file);
  if(error){ alert('Não consegui enviar uma das imagens: ' + error.message); return null; }
  const { data } = sb.storage.from('aprovacoes-imagens').getPublicUrl(nomeArquivo);
  return data?.publicUrl || null;
}

async function criarAprovacao(e){
  e.preventDefault();
  const titulo = document.getElementById('apTitulo').value.trim();
  if(!titulo) return;
  const ehChecklist = document.getElementById('apEhChecklist').checked;

  const tipoAprovacao = document.getElementById('apTipo').value;
  const dadosAprovacao = {
    projeto_id: projetoAtualId,
    tipo: tipoAprovacao,
    titulo,
    etapa_id: document.getElementById('apEtapa').value || null,
    descricao: document.getElementById('apDescricao').value.trim() || null,
    eh_checklist: ehChecklist,
  };
  if(tipoAprovacao === 'aditivo'){
    const valorAditivo = parseValorBR(document.getElementById('apAditivoValor').value);
    if(!valorAditivo || valorAditivo <= 0){
      alert('Informe o valor do aditivo para enviar ao cliente.');
      return;
    }
    dadosAprovacao.aditivo_valor = valorAditivo;
    dadosAprovacao.aditivo_prazo_dias = document.getElementById('apAditivoPrazo').value.trim()
      ? Number(document.getElementById('apAditivoPrazo').value) : null;
    dadosAprovacao.aditivo_pagamento = document.getElementById('apAditivoPagamento').value.trim() || null;
  }
  let resultado = await sb.from('aprovacoes_cliente').insert(dadosAprovacao).select('id').single();
  if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error) && tipoAprovacao === 'aditivo'){
    alert('O aditivo precisa do SQL aditivos.sql rodado 1 vez no Supabase para guardar valor, prazo e pagamento.');
    return;
  }
  if(checarErro(resultado, 'criar aprovação')) return;

  if(ehChecklist){
    const modelo = document.getElementById('apModeloChecklist').value;
    let linhasItens = [];

    if(modelo==='manual'){
      const itens = document.getElementById('apItensChecklist').value.split('\n').map(i => i.trim()).filter(Boolean);
      linhasItens = itens.map((item, i) => ({ aprovacao_id: resultado.data.id, item, ordem: i, opcoes: null }));
    } else {
      const grupos = modelo==='dele' ? [CHECKLIST_ARMARIO_TEMPLATE[0]]
        : modelo==='dela' ? [CHECKLIST_ARMARIO_TEMPLATE[1]]
        : CHECKLIST_ARMARIO_TEMPLATE; // dele_dela
      let ordem = 0;
      grupos.forEach(([grupoNome, itens]) => {
        itens.forEach(([item, opcoes]) => {
          linhasItens.push({
            aprovacao_id: resultado.data.id,
            item: `${item} (${grupoNome})`,
            opcoes: opcoes.join(','),
            ordem: ordem++,
          });
        });
      });
    }

    if(linhasItens.length > 0){
      const resultadoItens = await sb.from('aprovacao_checklist_itens').insert(linhasItens);
      if(checarErro(resultadoItens, 'criar itens do checklist')) return;
    }
  }

  const arquivos = Array.from(document.getElementById('apImagens').files || []);
  if(arquivos.length > 0){
    const urls = await Promise.all(arquivos.map(uploadImagemAprovacao));
    const validas = urls.filter(Boolean);
    if(validas.length > 0){
      await sb.from('aprovacao_imagens').insert(validas.map((url, i) => ({ aprovacao_id: resultado.data.id, url, ordem: i })));
    }
  }

  e.target.reset();
  document.getElementById('blocoChecklistAprovacao').classList.add('hidden');
  document.getElementById('blocoAditivo')?.classList.add('hidden');
  toggleForm('formNovaAprovacao', false);
  loadAprovacoes();
}

async function imprimirChecklistAprovacao(aprovacaoId){
  const [{ data: aprovacao }, { data: itens }] = await Promise.all([
    sb.from('aprovacoes_cliente').select('titulo,descricao,criado_em').eq('id', aprovacaoId).single(),
    sb.from('aprovacao_checklist_itens').select('*').eq('aprovacao_id', aprovacaoId).order('ordem'),
  ]);
  if(!aprovacao || !dadosProjetoAtual) return;

  // Agrupa pelo texto entre parênteses no fim do item (ex: "Cueca (Armário Dele)"), se houver
  const grupos = new Map();
  (itens||[]).forEach(i => {
    const match = i.item.match(/^(.*)\s\(([^)]+)\)$/);
    const grupo = match ? match[2] : 'Itens';
    const nomeLimpo = match ? match[1] : i.item;
    if(!grupos.has(grupo)) grupos.set(grupo, []);
    grupos.get(grupo).push({ ...i, nomeLimpo });
  });

  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`${esc(aprovacao.titulo)} — ${esc(dadosProjetoAtual.nome)}`, `    <h1>${esc(aprovacao.titulo)}</h1>
    <p style="color:#5C554C;">${esc(dadosProjetoAtual.nome)} · ${new Date(aprovacao.criado_em).toLocaleDateString('pt-BR')}</p>
    ${aprovacao.descricao ? `<p>${esc(aprovacao.descricao)}</p>` : ''}
    ${Array.from(grupos.entries()).map(([grupo, itensGrupo]) => `
      <h2>${esc(grupo)}</h2>
      <table>
        ${itensGrupo.map(i => `<tr><td>${esc(i.nomeLimpo)}</td><td class="${i.resposta_opcao?'':'sem-resposta'}">${esc(i.resposta_opcao || (i.marcado?'Marcado':'—'))}</td></tr>`).join('')}
      </table>
    `).join('')}
    
    `, `table{width:100%;border-collapse:collapse;font-size:13px;}
td{padding:6px 0;border-bottom:1px solid #F6F2EC;}
td:last-child{text-align:right;font-weight:600;}
.sem-resposta{color:#9C948A;font-style:italic;font-weight:400;}`));
  janela.document.close();
}

async function gerarParcelaAditivo(id){
  const { data: aditivo } = await sb.from('aprovacoes_cliente')
    .select('id,titulo,aditivo_valor,aditivo_pagamento,aditivo_parcela_gerada_em')
    .eq('id', id).single();
  if(!aditivo || !aditivo.aditivo_valor) return;
  if(aditivo.aditivo_parcela_gerada_em){
    alert('A parcela deste aditivo já foi gerada.');
    return;
  }
  const vencimento = prompt(
    `Gerar parcela de ${fmtMoeda(aditivo.aditivo_valor)} no Financeiro.\nVencimento (AAAA-MM-DD):`,
    dataLocalISO());
  if(!vencimento) return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(vencimento.trim())){
    alert('Use a data no formato AAAA-MM-DD, por exemplo 2026-12-20.');
    return;
  }
  if(!confirm(`Confirmar parcela de ${fmtMoeda(aditivo.aditivo_valor)} com vencimento em ${fmtDataBR(vencimento.trim())}?`)) return;
  const resultado = await sb.from('financeiro_parcelas').insert({
    projeto_id: projetoAtualId,
    descricao: `Aditivo — ${aditivo.titulo}`,
    valor: Number(aditivo.aditivo_valor),
    vencimento: vencimento.trim(),
  });
  if(checarErro(resultado, 'gerar parcela do aditivo')) return;
  await sb.from('aprovacoes_cliente')
    .update({ aditivo_parcela_gerada_em: new Date().toISOString() }).eq('id', id);
  alert('Parcela gerada no Financeiro.');
  loadAprovacoes();
}

async function marcarAprovacaoManual(id){
  if(!confirm('Marcar como aprovado manualmente? Use isso só se o cliente aprovou por fora do sistema (WhatsApp, e-mail, presencial).')) return;
  await sb.from('aprovacoes_cliente').update({ status: 'aprovado', data_resposta: new Date().toISOString() }).eq('id', id);
  loadAprovacoes();
}
async function excluirAprovacao(id){
  await excluirComConfirmacao('aprovacoes_cliente', id, 'essa aprovação e tudo que o cliente já respondeu nela', () => loadAprovacoes());
}

/* ================= ORÇAMENTOS (dentro do projeto) ================= */
const STATUS_ORC_LABEL_PD = { aberto:'Em análise', aprovado:'Aprovado', recusado:'Recusado' };
const STATUS_ORC_COR_PD = { aberto:'var(--clay)', aprovado:'var(--sage)', recusado:'var(--alert)' };

async function uploadArquivoOrcamento(file){
  const ext = file.name.split('.').pop();
  const nomeArquivo = `orc-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}.${ext}`;
  const { error } = await sb.storage.from('anexos').upload(nomeArquivo, file);
  if(error){ alert('Não consegui enviar o PDF: ' + error.message); return null; }
  const { data } = sb.storage.from('anexos').getPublicUrl(nomeArquivo);
  return data?.publicUrl || null;
}

async function loadOrcamentosProjeto(){
  const [{ data: orcamentos }, { data: fornecedores }] = await Promise.all([
    sb.from('orcamentos').select('id,descricao,valor,status,arquivo_url,nome_arquivo,fornecedor_id,fornecedores(nome)').eq('projeto_id', projetoAtualId).order('criado_em',{ascending:false}),
    sb.from('fornecedores').select('id,nome').order('nome'),
  ]);

  document.getElementById('poFornecedor').innerHTML = '<option value="">Sem fornecedor vinculado</option>' +
    (fornecedores||[]).map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('');

  let aberto = 0, aprovado = 0;
  (orcamentos||[]).forEach(o => { if(o.status==='aberto') aberto += Number(o.valor); if(o.status==='aprovado') aprovado += Number(o.valor); });
  document.getElementById('pdOrcAberto').textContent = fmtMoeda(aberto);
  document.getElementById('pdOrcAberto').style.color = STATUS_ORC_COR_PD.aberto;
  document.getElementById('pdOrcAprovado').textContent = fmtMoeda(aprovado);
  document.getElementById('pdOrcAprovado').style.color = STATUS_ORC_COR_PD.aprovado;

  document.getElementById('listaOrcamentosProjeto').innerHTML = (orcamentos||[]).length===0
    ? '<p class="muted">Nenhum orçamento lançado ainda.</p>'
    : orcamentos.map(o => `
      <div class="task-card">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <div>
            <p style="font-size:14px;font-weight:500;margin:0;">${esc(o.descricao||'Orçamento')}</p>
            <p style="font-size:12px;color:var(--graphite);margin:2px 0 0;">${esc(o.fornecedores?.nome||'')}${o.fornecedores?.nome?' · ':''}${fmtMoeda(o.valor)}</p>
          </div>
          <button class="remove-link" onclick="excluirOrcamentoProjeto('${o.id}')">remover</button>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
          <select onchange="atualizarStatusOrcamentoProjeto('${o.id}', this.value)" style="font-size:12px;border:1px solid ${STATUS_ORC_COR_PD[o.status]};color:${STATUS_ORC_COR_PD[o.status]};border-radius:8px;padding:5px 8px;">
            ${Object.entries(STATUS_ORC_LABEL_PD).map(([v,l]) => `<option value="${v}" ${v===o.status?'selected':''}>${l}</option>`).join('')}
          </select>
          ${o.arquivo_url ? `<a href="${esc(o.arquivo_url)}" target="_blank" rel="noopener" style="font-size:12px;color:var(--terracotta);">${esc(o.nome_arquivo||'ver PDF')}</a>` : ''}
        </div>
      </div>`).join('');
}

async function criarOrcamentoProjeto(e){
  e.preventDefault();
  const valor = document.getElementById('poValor').value;
  if(!valor) return;

  const arquivo = document.getElementById('poArquivo').files[0];
  let arquivoUrl = null, nomeArquivo = null;
  if(arquivo){
    arquivoUrl = await uploadArquivoOrcamento(arquivo);
    nomeArquivo = arquivo.name;
  }

  const resultado = await sb.from('orcamentos').insert({
    projeto_id: projetoAtualId,
    fornecedor_id: document.getElementById('poFornecedor').value || null,
    descricao: document.getElementById('poDescricao').value.trim() || null,
    valor: parseValorBR(valor),
    arquivo_url: arquivoUrl,
    nome_arquivo: nomeArquivo,
  });
  if(checarErro(resultado, 'criar orçamento')) return;
  e.target.reset();
  toggleForm('formOrcamentoProjeto', false);
  loadOrcamentosProjeto();
}

async function atualizarStatusOrcamentoProjeto(id, status){
  await sb.from('orcamentos').update({ status }).eq('id', id);
  loadOrcamentosProjeto();
}
async function excluirOrcamentoProjeto(id){
  await excluirComConfirmacao('orcamentos', id, 'esse orçamento', () => loadOrcamentosProjeto());
}


/* ================= ESPECIFICAÇÕES E COMPRAS POR AMBIENTE =================
   Lista item a item do projeto: ambiente, quantidade, valor, fornecedor
   ou link de compra, e status até a entrega. Comissão RT não entra aqui:
   continua lançada separada no Financeiro, pelo valor fechado com a empresa. */
const STATUS_ESP_LABEL = {
  especificado:'Especificado', cotado:'Cotado', aprovado:'Aprovado · comprar',
  comprado:'Comprado', entregue:'Entregue',
};
const STATUS_ESP_COR = {
  especificado:'#5C554C', cotado:'#8A6D3B', aprovado:'#926348',
  comprado:'#43543F', entregue:'#5C6E5A',
};
let _especificacoesProjeto = [];

function totalEspecificacao(item){
  const qtd = Number(item.quantidade) > 0 ? Number(item.quantidade) : 1;
  return qtd * Number(item.valor_unitario || 0);
}
function linkWhatsFornecedor(telefone){
  const digitos = String(telefone || '').replace(/\D/g, '');
  if(digitos.length < 10) return null;
  return 'https://wa.me/' + (digitos.length <= 11 ? '55' + digitos : digitos);
}

async function loadEspecificacoes(){
  const [{ data: itens, error }, { data: fornecedores }, { data: ambientes }] = await Promise.all([
    sb.from('projeto_especificacoes')
      .select('*, fornecedores(nome,telefone)')
      .eq('projeto_id', projetoAtualId)
      .order('ambiente', { ascending:true, nullsFirst:false })
      .order('criado_em', { ascending:true }),
    sb.from('fornecedores').select('id,nome,telefone').order('nome'),
    sb.from('ambientes').select('id,nome').eq('projeto_id', projetoAtualId).order('ordem'),
  ]);
  if(error){
    document.getElementById('listaEspecificacoes').innerHTML =
      '<p class="muted">As especificações precisam do SQL especificacoes.sql rodado 1 vez no Supabase.</p>';
    return;
  }
  _especificacoesProjeto = itens || [];
  document.getElementById('espFornecedor').innerHTML = '<option value="">Sem fornecedor vinculado</option>' +
    (fornecedores || []).map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('');
  const nomesAmbientes = [...new Set([
    ...(ambientes || []).map(a => a.nome),
    ..._especificacoesProjeto.map(i => i.ambiente).filter(Boolean),
  ])];
  document.getElementById('espAmbientesLista').innerHTML =
    nomesAmbientes.map(n => `<option value="${esc(n)}"></option>`).join('');
  const filtro = document.getElementById('espFiltroAmbiente');
  const filtroAtual = filtro.value;
  filtro.innerHTML = '<option value="">Todos os ambientes</option>' +
    nomesAmbientes.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  filtro.value = nomesAmbientes.includes(filtroAtual) ? filtroAtual : '';
  renderEspecificacoes();
}

function renderEspecificacoes(){
  const itens = _especificacoesProjeto;
  const soma = lista => lista.reduce((t,i) => t + totalEspecificacao(i), 0);
  const aprovados = itens.filter(i => ['aprovado','comprado','entregue'].includes(i.status));
  const comprados = itens.filter(i => ['comprado','entregue'].includes(i.status));
  const entregues = itens.filter(i => i.status === 'entregue');
  document.getElementById('espTotalEspecificado').textContent = fmtMoeda(soma(itens));
  document.getElementById('espQtdEspecificado').textContent = `${itens.length} ${itens.length === 1 ? 'item' : 'itens'}`;
  document.getElementById('espTotalAprovado').textContent = fmtMoeda(soma(aprovados));
  document.getElementById('espQtdAprovado').textContent = `${aprovados.length} ${aprovados.length === 1 ? 'item' : 'itens'}`;
  document.getElementById('espTotalComprado').textContent = fmtMoeda(soma(comprados));
  document.getElementById('espQtdComprado').textContent =
    `${comprados.length} ${comprados.length === 1 ? 'item' : 'itens'} · ${entregues.length} ${entregues.length === 1 ? 'entregue' : 'entregues'}`;

  const filtroAmbiente = document.getElementById('espFiltroAmbiente').value;
  const visiveis = filtroAmbiente ? itens.filter(i => (i.ambiente || '') === filtroAmbiente) : itens;
  const cont = document.getElementById('listaEspecificacoes');
  if(visiveis.length === 0){
    cont.innerHTML = '<p class="muted">Nenhum item especificado ainda.</p>';
    return;
  }
  const grupos = new Map();
  visiveis.forEach(i => {
    const amb = i.ambiente || 'Sem ambiente';
    if(!grupos.has(amb)) grupos.set(amb, []);
    grupos.get(amb).push(i);
  });
  cont.innerHTML = [...grupos.entries()].map(([ambiente, lista]) => `
    <p class="label" style="margin:18px 0 8px;color:var(--terracotta-dark);">${esc(ambiente)}</p>
    ${lista.map(i => {
      const whats = linkWhatsFornecedor(i.fornecedores?.telefone);
      const detalhe = [
        i.quantidade ? `${String(i.quantidade).replace('.', ',')}${i.unidade ? ' ' + i.unidade : ''}` : '',
        i.valor_unitario ? fmtMoeda(i.valor_unitario) + (i.unidade ? '/' + i.unidade : '') : '',
        i.fornecedores?.nome || '',
      ].filter(Boolean).join(' · ');
      return `
      <div class="task-card">
        <div style="display:flex;justify-content:space-between;gap:10px;">
          <div>
            <p style="font-size:14px;font-weight:500;margin:0;">${esc(i.item)}</p>
            ${detalhe ? `<p style="font-size:12px;color:var(--graphite);margin:2px 0 0;">${esc(detalhe)}</p>` : ''}
            ${i.observacao ? `<p style="font-size:12px;color:var(--graphite);margin:2px 0 0;">${esc(i.observacao)}</p>` : ''}
          </div>
          <div style="text-align:right;">
            <b>${fmtMoeda(totalEspecificacao(i))}</b>
            <div style="margin-top:4px;">
              <button class="remove-link" onclick="editarEspecificacao('${i.id}')">editar</button>
              <button class="remove-link" onclick="excluirEspecificacao('${i.id}')">remover</button>
            </div>
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap;">
          <select onchange="atualizarStatusEspecificacao('${i.id}', this.value)" style="font-size:12px;border:1px solid ${STATUS_ESP_COR[i.status]};color:${STATUS_ESP_COR[i.status]};border-radius:8px;padding:5px 8px;">
            ${Object.entries(STATUS_ESP_LABEL).map(([v,l]) => `<option value="${v}" ${v===i.status?'selected':''}>${l}</option>`).join('')}
          </select>
          <span style="font-size:12px;color:var(--graphite);display:flex;gap:12px;flex-wrap:wrap;">
            ${i.previsao_entrega && i.status !== 'entregue' ? `<span>entrega prevista ${fmtDataBR(i.previsao_entrega)}</span>` : ''}
            ${i.link_compra ? `<a href="${esc(i.link_compra)}" target="_blank" rel="noopener" style="color:var(--terracotta);">link de compra</a>` : ''}
            ${whats ? `<a href="${whats}" target="_blank" rel="noopener" style="color:var(--terracotta);">WhatsApp ${formatarTelefoneBR(i.fornecedores.telefone)}</a>` : ''}
          </span>
        </div>
      </div>`;
    }).join('')}
  `).join('');
}

function cancelarEspecificacao(){
  document.getElementById('formEspecificacao').reset();
  document.getElementById('espId').value = '';
  toggleForm('formEspecificacao', false);
}
function editarEspecificacao(id){
  const i = _especificacoesProjeto.find(x => x.id === id);
  if(!i) return;
  document.getElementById('espId').value = i.id;
  document.getElementById('espItem').value = i.item || '';
  document.getElementById('espAmbiente').value = i.ambiente || '';
  document.getElementById('espQuantidade').value = i.quantidade ?? '';
  document.getElementById('espUnidade').value = i.unidade || '';
  document.getElementById('espValorUnitario').value = i.valor_unitario ?? '';
  document.getElementById('espFornecedor').value = i.fornecedor_id || '';
  document.getElementById('espLink').value = i.link_compra || '';
  document.getElementById('espStatus').value = i.status || 'especificado';
  document.getElementById('espPrevisao').value = i.previsao_entrega || '';
  document.getElementById('espObservacao').value = i.observacao || '';
  toggleForm('formEspecificacao', true);
}
async function salvarEspecificacao(e){
  e.preventDefault();
  const dados = {
    projeto_id: projetoAtualId,
    item: document.getElementById('espItem').value.trim(),
    ambiente: document.getElementById('espAmbiente').value.trim() || null,
    quantidade: document.getElementById('espQuantidade').value.trim()
      ? parseValorBR(document.getElementById('espQuantidade').value) : null,
    unidade: document.getElementById('espUnidade').value.trim() || null,
    valor_unitario: document.getElementById('espValorUnitario').value.trim()
      ? parseValorBR(document.getElementById('espValorUnitario').value) : null,
    fornecedor_id: document.getElementById('espFornecedor').value || null,
    link_compra: document.getElementById('espLink').value.trim() || null,
    status: document.getElementById('espStatus').value,
    previsao_entrega: document.getElementById('espPrevisao').value || null,
    observacao: document.getElementById('espObservacao').value.trim() || null,
  };
  if(!dados.item) return;
  const id = document.getElementById('espId').value;
  const resultado = id
    ? await sb.from('projeto_especificacoes').update(dados).eq('id', id)
    : await sb.from('projeto_especificacoes').insert(dados);
  if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)){
    alert('As especificações precisam do SQL especificacoes.sql rodado 1 vez no Supabase.');
    return;
  }
  if(checarErro(resultado, 'salvar item especificado')) return;
  cancelarEspecificacao();
  loadEspecificacoes();
}
async function atualizarStatusEspecificacao(id, status){
  const resultado = await sb.from('projeto_especificacoes').update({ status }).eq('id', id);
  if(checarErro(resultado, 'atualizar status do item')) return;
  loadEspecificacoes();
}
async function excluirEspecificacao(id){
  await excluirComConfirmacao('projeto_especificacoes', id, 'esse item especificado', () => loadEspecificacoes());
}

/* ================= ATAS DE REUNIÃO ================= */
async function loadAtas(){
  const { data: atas } = await sb.from('atas_reuniao').select('*').eq('projeto_id', projetoAtualId).order('data', { ascending: false });
  window._atasProjeto = atas || [];

  document.getElementById('listaAtas').innerHTML = (atas||[]).length===0
    ? '<p class="muted">Nenhuma ata registrada ainda.</p>'
    : atas.map(a => `
      <div class="task-card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <div>
          <p style="font-size:14px;font-weight:500;margin:0;">Reunião · ${fmtDataBR(a.data)}</p>
          ${a.participantes ? `<p style="font-size:12px;color:var(--graphite);margin:2px 0 0;">${esc(a.participantes)}</p>` : ''}
          ${a.visivel_cliente ? '<span class="badge line" style="color:var(--sage);margin-top:6px;">visível pro cliente</span>' : ''}
        </div>
        <div style="display:flex;gap:10px;flex-shrink:0;">
          <button class="btn-ghost" style="font-size:12px;padding:0;" onclick="alternarAtaVisivelCliente('${a.id}', ${a.visivel_cliente})">${a.visivel_cliente?'ocultar do cliente':'mostrar pro cliente'}</button>
          <button class="btn-ghost" style="font-size:12px;padding:0;" onclick="abrirAta('${a.id}')">ver / imprimir</button>
          <button class="remove-link" onclick="excluirAta('${a.id}')">remover</button>
        </div>
      </div>`).join('');
}

async function criarAta(e){
  e.preventDefault();
  const data = document.getElementById('ataData').value;
  if(!data) return;
  const resultado = await sb.from('atas_reuniao').insert({
    projeto_id: projetoAtualId,
    data,
    participantes: document.getElementById('ataParticipantes').value.trim() || null,
    decisoes: document.getElementById('ataDecisoes').value.trim() || null,
    pendencias: document.getElementById('ataPendencias').value.trim() || null,
    responsaveis: document.getElementById('ataResponsaveis').value.trim() || null,
    visivel_cliente: document.getElementById('ataVisivelCliente').checked,
  });
  if(checarErro(resultado, 'salvar ata')) return;
  e.target.reset();
  toggleForm('formNovaAta', false);
  loadAtas();
}

async function excluirAta(id){
  await excluirComConfirmacao('atas_reuniao', id, 'essa ata de reunião', () => loadAtas());
}

function abrirAta(id){
  const a = (window._atasProjeto||[]).find(x => x.id===id);
  if(!a || !dadosProjetoAtual) return;
  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`Ata de Reunião — ${esc(dadosProjetoAtual.nome)}`, `    <h1>Ata de Reunião</h1>
    <p style="color:#5C554C;">${esc(dadosProjetoAtual.nome)} · ${fmtDataBR(a.data)}</p>

    <h2>Participantes</h2>
    <p>${esc(a.participantes || '—')}</p>

    <h2>Decisões tomadas</h2>
    <p>${esc(a.decisoes || '—')}</p>

    <h2>Pendências</h2>
    <p>${esc(a.pendencias || '—')}</p>

    <h2>Responsáveis</h2>
    <p>${esc(a.responsaveis || '—')}</p>
    
    `, `p{font-size:14px;white-space:pre-wrap;}`));
  janela.document.close();
}

/* ================= BRIEFING DO PROJETO ================= */
const BRIEFING_TEMPLATE = [
  ["Estilo de Vida dos Moradores", "Perfil dos moradores", [
    "Quantas pessoas moram na casa?",
    "Idade dos moradores?",
    "Profissão dos moradores?",
    "Há alguma restrição de mobilidade ou necessidade especial?",
    "Há intenção de aumentar a família em breve?",
    "Alguém fuma?",
  ]],
  ["Estilo de Vida dos Moradores", "Rotina Diária", [
    "Como é um dia típico de vocês em casa?",
    "Onde costumam se reunir para as refeições?",
    "A cozinha é um espaço de convivência ou mais funcional? Quem costuma cozinhar?",
    "Gosta de cozinhar com os amigos?",
  ]],
  ["Estilo de Vida dos Moradores", "Trabalho e Estudo", [
    "Trabalham de casa / Home Office / Rotina de estudos?",
  ]],
  ["Estilo de Vida dos Moradores", "Lazer e Convívio", [
    "Hobby favorito?",
    "O que você ama fazer em casa?",
    "Qual ambiente é o “coração da casa” para vocês?",
    "Quais atividades costumam fazer juntos em casa? (filmes, jogos, leitura, música, exercícios)",
    "Aos finais de semana vocês costumam ficar em casa?",
    "Costumam receber com frequência? Quantas pessoas em média? Normalmente se reúnem em qual ambiente da casa?",
    "Cultiva plantas, flores ou temperos? Onde gostaria de ter um cantinho para essa prática?",
    "Você tem o hábito de ler? Qual o seu lugar preferido na casa para isso?",
    "Pratica algum outro esporte que precise de espaço para guardar os acessórios?",
  ]],
  ["Estilo de Vida dos Moradores", "Hábitos Específicos / Necessidades", [
    "Existem necessidades funcionais que devemos considerar no projeto? (ex: espaço para guardar equipamentos, instrumentos musicais, bicicletas, coleções, etc.)",
    "Há objetos ou móveis que precisam ser mantidos no novo projeto? (ex: piano, mesa de jantar, coleção, obra de arte)",
    "Você coleciona objetos?",
    "Tem objetos a serem guardados com chaves ou cofre?",
  ]],
  ["Estilo de Vida dos Moradores", "Animais de estimação", [
    "Possui animais de estimação?",
    "Deseja um espaço específico para eles (ex: caminha, banho, área de higiene)?",
    "Há locais onde não devem ter acesso?",
    "Alguma necessidade especial a considerar (piso, segurança, materiais, odores, limpeza)?",
  ]],
  ["Estilo de Vida dos Moradores", "Desejos e Expectativas", [
    "Quando pensam na casa dos sonhos, o que vem à mente primeiro?",
    "Qual sensação vocês gostariam de ter ao chegar em casa?",
    "Há alguma referência de estilo de casa que admiram?",
    "O que você não gosta na sua casa atual?",
    "Quando imagina a disposição dos cômodos da casa, o que você visualiza? Importante alinhar as expectativas das posições dos quartos e salas em relação à piscina, rua, etc.",
  ]],
  ["Materialidade / Conceito do Projeto", "Piso (Porcelanato, Vinílico, Laminado)", [
    "Qual opção de piso?",
    "Qual cor / tom?",
    "Acabamento fosco ou brilho?",
  ]],
  ["Materialidade / Conceito do Projeto", "Pedra (Quartzo, Granito, Mármore, Porcelanato)", [
    "Qual tipo de pedra?",
    "Igual em toda a casa?",
    "Qual cor?",
    "Acabamento: Rebaixo Italiano?",
    "Frontão alto / baixo?",
    "Outras observações importantes",
  ]],
  ["Materialidade / Conceito do Projeto", "Revestimentos", [
    "Reprodução pedra, cimento, madeira, marmorizado?",
    "Acabamento fosco ou brilho?",
    "Preferência de marca?",
    "Preferência pela dimensão da peça (90x90, 120x120..)?",
    "Tem fornecedor ou marceneiro de confiança que deseja manter?",
    "Outras observações importantes",
  ]],
  ["Materialidade / Conceito do Projeto", "Louças", [
    "Quais marcas de louças você prefere? (Ex.: Deca, Docol, Roca, Hansgrohe, Grohe)",
    "Prefere branca comum ou gostaria de alguma cor diferente?",
  ]],
  ["Materialidade / Conceito do Projeto", "Metais", [
    "Quais marcas de metais você prefere? (Ex.: Deca, Docol, Roca, Hansgrohe, Grohe)",
    "Qual cor prefere? Cromado, Preto, Escovado (Inox, Níquel ou Aço), Dourado, Rose Gold, Cobre, Bronze?",
  ]],
  ["Materialidade / Conceito do Projeto", "Teto / Forro", [
    "Qual tipo de teto ou forro você deseja? (Ex.: gesso rebaixado, madeira, laje aparente)",
    "Gosta de cortineiro iluminado?",
    "Gosta de sanca iluminada nos banheiros?",
  ]],
  ["Materialidade / Conceito do Projeto", "Cores", [
    "Cores preferidas?",
    "Cores que não gosta?",
    "Prefere tons pastéis ou vibrantes?",
    "Prefere cinza ou bege?",
  ]],
  ["Materialidade / Conceito do Projeto", "Paredes", [
    "Prefere paredes brancas ou com cores?",
    "Gosta de pontos de cor ou ambientes neutros?",
    "Gosta de papel de parede, painéis, boiserie?",
  ]],
  ["Materialidade / Conceito do Projeto", "Decoração", [
    "Gosta de quadros, esculturas, obras de arte? Quais tipos?",
    "Gosta de espelhos na decoração?",
  ]],
  ["Materialidade / Conceito do Projeto", "Iluminação", [
    "Qual tipo de iluminação você gosta? (exemplo: muita luz, pouca luz, direta, fria, quente)",
    "Deseja fitas de LED, spots, pendentes ou arandelas?",
  ]],
  ["Materialidade / Conceito do Projeto", "Esquadrias", [
    "Qual material você prefere para esquadrias? (Ex.: alumínio, madeira, PVC)",
  ]],
  ["Materialidade / Conceito do Projeto", "Marcenaria", [
    "Quais cores de MDF você gosta?",
    "Quais tons de madeira, mais claro / escuro?",
    "Tem alguma marca de preferência?",
    "Tem fornecedor ou marceneiro de confiança que deseja manter?",
  ]],
  ["Materialidade / Conceito do Projeto", "Outros pontos", [
    "Gosta e deseja automação? (Som, vídeo, ar condicionado, cortinas)",
    "Tem preferência no tipo de aquecimento: elétrico, boiler ou solar?",
    "Qual seu “budget / orçamento” para esta reforma?",
  ]],
  ["Cozinha", "Layout e estilo", [
    "Qual o tipo de cozinha desejada? Fechada / Integrada / Com ilha / Com torre quente",
    "Qual estilo de cozinha te agrada mais? Provençal / Moderno / Rústico / Industrial / Escandinavo / Outro",
    "Deseja espaço para refeições? Balcão / Mesa / Ilha com função / Não",
    "Deseja uma despensa próxima à cozinha?",
    "Outras observações importantes",
  ]],
  ["Cozinha", "Eletrodomésticos e equipamentos", [
    "Cooktop: gás / indução / elétrico — quantas bocas?",
    "Forno: elétrico / a gás — embutido ou externo?",
    "Micro-ondas: embutido ou de bancada?",
    "Lava-louças: sim / não — embutida ou de piso?",
    "Geladeira: duplex / side-by-side / french door — com dispenser?",
    "Cervejeira ou adega climatizada?",
    "Coifa ou depurador? Tem ideia de modelo?",
    "Máquina de café de bancada?",
    "Outros: air fryer, mixer, liquidificador, purificador de água, etc.",
    "Gostaria de uma churrasqueira ou forno para pizza? Se for churrasqueira, a carvão, elétrica ou a gás?",
    "Algum eletrodoméstico será reaproveitado? Quais?",
    "Tem preferência por marcas ou modelos específicos?",
    "Deseja que os eletros fiquem aparentes ou embutidos na marcenaria?",
  ]],
  ["Cozinha", "Cubas, torneiras e acessórios", [
    "Qual tipo de cuba você prefere? Inox / Quartzo / Cerâmica / Esculpida",
    "Quantas cubas? Simples / dupla / cuba auxiliar",
    "Qual tipo de torneira você prefere? Monocomando / Gourmet / Articulada / Com filtro",
    "Deseja lixeira embutida? Em qual local?",
    "Deseja porta sabão embutido na bancada?",
    "Gosta da ideia de cristaleira ou fruteira embutida?",
  ]],
  ["Cozinha", "Marcenaria e acabamentos", [
    "Como prefere os armários inferiores? Gavetas / Portas / Gavetões",
    "E os superiores? Portas verticais / horizontais / basculantes",
    "Quais cores e acabamentos de marcenaria você prefere? (fosco, brilho, amadeirado, colorido, etc.)",
  ]],
  ["Cozinha", "Revestimentos e piso", [
    "Qual tipo de revestimento de parede você deseja? Cerâmica / Porcelanato / Pastilha / Painel / Outro",
    "Tem preferência por cor, textura ou padrão?",
    "Deseja o mesmo piso da casa ou diferente?",
  ]],
  ["Cozinha", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Sala de Estar e Jantar", null, [
    "Prefere sala integrada ou separada da cozinha?",
    "Deseja que a sala tenha acesso direto à varanda ou área externa?",
    "Quantas pessoas costumam usar esse espaço?",
    "Quais equipamentos deseja incluir? (TV, som, projetor, etc.)",
    "Qual o tamanho ideal da TV?",
    "Quantos lugares deseja na mesa de jantar?",
    "Prefere mesa redonda, quadrada ou retangular?",
    "Deseja buffet, aparador ou cristaleira como apoio?",
    "Qual estilo de decoração você prefere?",
    "Gosta de quadros, esculturas ou objetos decorativos?",
    "Há algum móvel existente que será reaproveitado?",
    "Que tipo de sofá você gosta? Retrátil / Fixo / Modular",
    "Gosta de tapetes, cortinas, quadros? Tem preferência por estilo?",
    "Deseja incluir espaço para home office?",
    "Que tipo de iluminação você prefere nesse ambiente?",
    "Gosta de plantas? Naturais ou artificiais?",
    "Outras observações importantes",
  ]],
  ["Sala de Estar e Jantar", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Quarto Casal", null, [
    "Qual o tamanho da cama desejada? (Casal, Queen, King ou SuperKing)",
    "Deseja TV no quarto?",
    "Prefere closet ou armário? Quantas portas/gavetas?",
    "Deseja penteadeira?",
    "Precisa de cofre embutido?",
    "Deseja espaço para estudos, leitura ou maquiagem?",
    "Qual estilo de cabeceira você prefere? Vertical / Horizontal / Estofada / MDF",
    "Gosta de espelhos? Em quais locais?",
    "Prefere cortinas ou persianas?",
    "Gosta de tapetes no quarto?",
    "Prefere decoração simétrica ou orgânica?",
    "Que tipo de iluminação deseja? Pendentes / Arandelas / Abajur",
    "Qual tipo de piso prefere?",
    "Quais cores de MDF mais lhe agradam?",
    "Tem referências visuais de quartos que gosta?",
    "Há hábitos específicos que influenciam esse ambiente?",
    "Outras observações importantes",
  ]],
  ["Quarto Filhos / Infantil", null, [
    "Qual a idade da criança ou jovem?",
    "Qual o tamanho da cama desejada? Solteiro / Viúva / Casal",
    "Deseja incluir berço ou cama montessoriana?",
    "Deseja TV no quarto?",
    "Precisa de espaço para estudos ou atividades?",
    "Deseja incluir brinquedoteca ou área lúdica?",
    "Gosta de incluir nichos, prateleiras ou estantes?",
    "Prefere armário ou cômoda?",
    "Deseja incluir espaço para leitura?",
    "Gosta de temas ou personagens na decoração?",
    "Prefere cores vibrantes, pastéis ou neutras?",
    "Que tipo de iluminação deseja? Luz geral / Luz noturna / LED colorido",
    "Deseja cortinas ou persianas?",
    "Gosta de tapetes?",
    "Há alguma necessidade especial (acessibilidade, segurança, alergias)?",
    "Tem referências visuais de quartos infantis que gosta?",
    "Outras observações importantes",
  ]],
  ["Quarto de Hóspedes", null, [
    "Qual o tamanho da cama desejada? Solteiro / Casal / Queen",
    "Deseja TV no quarto?",
    "Precisa de armário ou apenas espaço para mala?",
    "Deseja incluir escrivaninha ou apoio para trabalho?",
    "Prefere decoração neutra ou com personalidade?",
    "Gosta de incluir quadros, espelhos ou objetos decorativos?",
    "Deseja cortinas ou persianas?",
    "Gosta de tapetes nesse ambiente?",
    "Que tipo de iluminação deseja?",
    "Precisa de tomadas e pontos de carregamento acessíveis?",
    "Outras observações importantes",
  ]],
  ["Home Office", null, [
    "Deseja suíte reversível ou ambiente separado?",
    "Qual sensação gostaria de sentir nesse espaço?",
    "Quais cores prefere e quais deseja evitar?",
    "Há mobiliário existente que será reaproveitado?",
    "Quais itens deseja incluir? Mesa / Estante / Cofre / Nichos",
    "Deseja mini copa, cantinho do café ou frigobar?",
    "Receberá clientes externos nesse espaço?",
    "Qual tipo de cortina prefere?",
    "Haverá equipamentos específicos? Impressora 3D, encadernadora, etc.",
    "Qual tipo de piso deseja?",
    "Deseja espaço para leitura?",
    "Deseja automação ou som embutido?",
    "Outras observações importantes",
  ]],
  ["Closet", null, [
    "Prefere closet aberto ou com portas?",
    "Se com portas, prefere MDF ou vidro?",
    "Deseja iluminação interna nos armários?",
    "Precisa de espelho de corpo inteiro?",
    "Deseja ilha central?",
    "O closet será dividido para duas pessoas?",
    "Precisa de espaço para vestidos longos?",
    "Quantos sapatos possui? Prefere armazenar em altura média ou baixa?",
    "Prefere gavetas ou prateleiras?",
    "Deseja penteadeira dentro do closet?",
    "Qual tipo de piso deseja?",
    "Prefere tons claros ou escuros?",
    "Outras observações importantes",
  ]],
  ["Closet", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Banheiros", null, [
    "Quantas pessoas usarão esse banheiro?",
    "Qual estilo de decoração você prefere?",
    "Qual tipo de cuba deseja? Apoio / Embutida / Semi-encaixe / Esculpida / Sobrepor",
    "Qual tipo de bacia sanitária prefere? Com caixa / Sem caixa / Suspensa",
    "Deseja ducha higiênica? Qual lado?",
    "Qual tipo de chuveiro prefere? De teto / De parede / Elétrico / Aquecido / Duplo",
    "Deseja nicho dentro do box?",
    "Deseja banheira?",
    "Deseja toalheiro aquecido?",
    "Prefere espelho redondo ou retangular?",
    "Deseja armários embutidos no espelho?",
    "Precisa de muito armazenamento?",
    "Deseja som embutido ou automação?",
    "Prefere ralo oculto, padrão, linear ou quadrado?",
    "Qual tipo de abertura do box prefere? Abrir / Correr / Camarão",
    "Quais revestimentos e metais deseja usar?",
    "Outras observações importantes",
  ]],
  ["Banheiros", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Varanda", null, [
    "Prefere aberta ou fechada?",
    "Quais equipamentos deseja incluir? (churrasqueira, forno de pizza, cervejeira, TV, etc.)",
    "Se for churrasqueira, a carvão, elétrica ou a gás?",
    "Cervejeira ou adega?",
    "Deseja plantas? Naturais ou artificiais? Quais espécies?",
    "Gostaria de redes ou balanço?",
  ]],
  ["Varanda", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Área Gourmet", null, [
    "Quais equipamentos deseja incluir? (churrasqueira, forno de pizza, cervejeira, TV, etc.)",
    "Qual estilo prefere? Moderno / Rústico / Outro",
    "Quais revestimentos gosta? Cimento queimado / Tijolinho / Amadeirado",
    "Deseja o mesmo piso da casa ou diferente?",
    "Deseja ilha? Com função ou apenas apoio?",
    "Precisa de muitos armários?",
    "Deseja criar diferentes espaços de interação? (TV, redes, mesa, ilha com assentos)",
    "Terá piscina? Qual formato? Com prainha, hidro ou sauna integrada?",
    "Outras observações importantes sobre esse espaço?",
    "E os superiores? Portas verticais / horizontais",
    "Quais cores e acabamentos de marcenaria você prefere?",
    "Qual tipo de revestimento de parede e piso deseja?",
    "Qual estilo de cozinha te agrada mais? Provençal / Moderno / Rústico / Outro",
    "Deseja espaço para refeições? Balcão / Mesa / Ilha com função",
    "Deseja uma despensa próxima à cozinha?",
    "Haverá alguma intervenção civil? (demolições, novos pontos hidráulicos, etc.)",
  ]],
  ["Área Gourmet", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Jardim Externo", null, [
    "Deseja jardim frontal, lateral ou nos fundos?",
    "Qual estilo de jardim prefere? Tropical / Contemporâneo / Japonês / Desértico / Outro",
    "Quais tipos de vegetação deseja? Grama / Arbustos / Árvores / Flores",
    "Deseja horta ou espaço para cultivo de temperos?",
    "Deseja sistema de irrigação automatizado?",
    "Que tipo de iluminação externa prefere? Decorativa / Funcional / Solar",
    "Deseja fonte, espelho d’água ou lago ornamental?",
    "Que tipo de caminhos e pisos prefere? Pedra / Madeira / Cimentício / Outro",
    "Deseja mobiliário externo? Bancos / Redes / Espreguiçadeiras",
    "Precisa de espaço para pets?",
    "Precisa de espaço para crianças?",
    "Tem referências visuais de jardins que gosta?",
    "Deseja um jardim de baixa manutenção?",
  ]],
  ["Jardim Externo", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Lavanderia e Área de Serviço", null, [
    "Quais funções a lavanderia deve atender? (lavar, passar, depósito, etc.)",
    "Deseja acesso direto à área externa?",
    "Quantos tanques serão necessários? Qual tipo? Inox / Louça / Pedra",
    "Qual tipo de máquina você usará? Superior / Frontal / Lava e seca",
    "Terá mais de uma máquina?",
    "Qual tipo de varal prefere? Piso / Parede / Teto",
    "Deseja torneiras com aquecimento?",
    "Prefere torneira de bancada ou de parede?",
    "Qual tipo de piso deseja?",
    "Quais cores para bancada e marcenaria você prefere?",
    "Gosta de marcenaria colorida?",
    "Tem referências visuais de lavanderias que gosta?",
  ]],
  ["Lavanderia e Área de Serviço", "Iluminação", [
    "Como você deseja a iluminação nesse ambiente?",
    "Tem alguma observação específica?",
  ]],
  ["Fachada", null, [
    "Qual estilo? Moderno, Clássico / Neoclássico, Contemporâneo, Minimalista, Industrial, Colonial, Rústico, Mediterrâneo, Escandinavo?",
    "Gosta de fachadas brancas ou com tons escuros?",
    "Gosta de pedras na fachada?",
    "Gosta de jardins?",
    "Que tipo de material prefere nas calçadas?",
    "Gostaria de alguma fonte ou espelho d'água?",
    "Que tipo de textura lhe atrai (em fachadas)? Madeira, cimento, metais, pedras?",
    "Outras observações importantes",
  ]],
];

let modoBriefingAtual = 'editar';
let buscaBriefingAtual = '';

/* Busca dentro do briefing: mostra as perguntas/respostas que batem com o termo,
   sem precisar abrir seção por seção. */
function filtrarBriefing(termo){
  buscaBriefingAtual = termo;
  const cont = document.getElementById('resultadosBuscaBriefing');
  const t = termo.trim().toLowerCase();

  // Some com as seções normais enquanto está buscando
  document.querySelectorAll('#briefingConteudo > details').forEach(el => {
    el.style.display = t.length >= 2 ? 'none' : '';
  });

  if(t.length < 2){ cont.innerHTML = ''; return; }

  const achados = (window._briefingRespostas||[]).filter(r =>
    (r.pergunta||'').toLowerCase().includes(t) || (r.resposta||'').toLowerCase().includes(t)
  );

  cont.innerHTML = achados.length===0
    ? `<p class="muted" style="padding:10px;">Nada encontrado pra "${esc(termo)}".</p>`
    : `<p class="muted" style="margin:0 0 10px;">${achados.length} resultado${achados.length>1?'s':''}</p>` +
      achados.map(r => `
        <div class="card" style="margin-bottom:8px;padding:14px;">
          <p class="mono" style="font-size:10.5px;text-transform:uppercase;color:var(--terracotta);margin:0 0 4px;">${esc(r.secao)}${r.subgrupo?` · ${esc(r.subgrupo)}`:''}</p>
          <label style="font-size:12.5px;color:var(--graphite);display:block;margin-bottom:4px;">${esc(r.pergunta)}</label>
          <textarea rows="2" onblur="salvarRespostaBriefing('${r.id}', this.value)" placeholder="Resposta..." style="width:100%;border:1px solid var(--line);border-radius:8px;padding:7px 9px;font-size:13px;font-family:inherit;">${esc(r.resposta||'')}</textarea>
        </div>`).join('');
}

async function loadBriefing(){
  const cont = document.getElementById('briefingConteudo');
  cont.innerHTML = '<p class="muted">Carregando...</p>';

  const { data: respostas } = await sb.from('briefing_respostas').select('*').eq('projeto_id', projetoAtualId).order('ordem');
  window._briefingRespostas = respostas || [];

  if(!respostas || respostas.length===0){
    cont.innerHTML = `<div class="card" style="max-width:560px;">
      <p class="label">Briefing</p>
      <p class="muted" style="margin-top:0;">As mesmas ${BRIEFING_TEMPLATE.reduce((s,g)=>s+g[2].length,0)} perguntas do formulário que vocês já usam, organizadas por seção — preenche aqui e fica salvo automaticamente, sem precisar da planilha.</p>
      <button class="btn" onclick="abrirSelecaoBriefing()">+ Iniciar briefing</button>
    </div>`;
    return;
  }

  const total = respostas.length;
  const respondidas = respostas.filter(r => r.resposta && r.resposta.trim()).length;
  const pct = total>0 ? Math.round((respondidas/total)*100) : 0;
  const secoes = [...new Set(respostas.map(r => r.secao))];

  const cabecalho = `
    <div class="briefing-resumo-card">
      <span class="briefing-resumo-pct">${pct}%</span>
      <div style="flex:1;">
        <p style="margin:0;font-size:14px;">${respondidas} de ${total} perguntas respondidas</p>
        <p class="muted" style="margin:2px 0 0;">${modoBriefingAtual==='editar' ? 'Preenche aos poucos, o sistema salva sozinho a cada resposta.' : 'Modo consulta — só as perguntas já respondidas.'}</p>
      </div>
      <div class="chip-select" style="margin:0;">
        <button type="button" class="chip ${modoBriefingAtual==='editar'?'on':''}" onclick="mudarModoBriefing('editar')">Editar</button>
        <button type="button" class="chip ${modoBriefingAtual==='resumo'?'on':''}" onclick="mudarModoBriefing('resumo')">Resumo</button>
      </div>
      ${modoBriefingAtual==='resumo' ? `<button class="btn-ghost" style="border:1px solid var(--line);border-radius:9px;font-size:12px;" onclick="imprimirBriefing()">Imprimir / PDF</button>` : ''}
      ${modoBriefingAtual==='editar' ? `<button class="btn-ghost" style="border:1px solid var(--line);border-radius:9px;font-size:12px;" onclick="abrirAdicionarSecaoBriefing()">+ Adicionar seção</button>` : ''}
    </div>
    <input id="buscaBriefing" placeholder="Buscar no briefing (ex: cor de MDF, cooktop, iluminação...)" value="${esc(buscaBriefingAtual)}" oninput="filtrarBriefing(this.value)" style="width:100%;border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin-bottom:16px;font-size:13.5px;" />
    <div id="resultadosBuscaBriefing"></div>`;

  if(modoBriefingAtual==='resumo'){
    const corpoResumo = secoes.map(secao => {
      const itensRespondidos = respostas.filter(r => r.secao===secao && r.resposta && r.resposta.trim());
      if(itensRespondidos.length===0) return '';
      return `<div class="card" style="margin-bottom:14px;">
        <p class="label" style="margin-bottom:10px;">${esc(secao)}</p>
        ${itensRespondidos.map(r => `
          <div style="margin-bottom:10px;">
            <p style="font-size:12.5px;color:var(--graphite);margin:0;">${esc(r.pergunta)}</p>
            <p style="font-size:13.5px;margin:2px 0 0;">${esc(r.resposta)}</p>
          </div>`).join('')}
      </div>`;
    }).join('');
    cont.innerHTML = cabecalho + (corpoResumo || '<p class="muted">Nenhuma pergunta respondida ainda.</p>');
    return;
  }

  const corpo = secoes.map(secao => {
    const itensSecao = respostas.filter(r => r.secao===secao);
    const respondidasSecao = itensSecao.filter(r => r.resposta && r.resposta.trim()).length;
    const subgrupos = [...new Set(itensSecao.map(r => r.subgrupo || '_'))];
    return `<details class="checklist-ambiente" style="margin-bottom:10px;">
      <summary class="checklist-ambiente-titulo">
        <span>${esc(secao)}</span>
        <span class="checklist-ambiente-count ${respondidasSecao===itensSecao.length?'completo':''}">${respondidasSecao}/${itensSecao.length}</span>
      </summary>
      <div class="checklist-ambiente-corpo">
        <div style="display:flex;gap:14px;margin-bottom:10px;flex-wrap:wrap;">
          <button class="btn-ghost" style="font-size:11.5px;padding:0;" onclick="adicionarPerguntaBriefing('${secao.replace(/'/g,"\\'")}', null)">+ pergunta</button>
          <button class="btn-ghost" style="font-size:11.5px;padding:0;" onclick="duplicarSecaoBriefing('${secao.replace(/'/g,"\\'")}')">⧉ duplicar seção</button>
          <button class="btn-ghost" style="font-size:11.5px;padding:0;" onclick="renomearSecaoBriefing('${secao.replace(/'/g,"\\'")}')">renomear seção</button>
        </div>
        ${subgrupos.map(sg => `
          ${sg!=='_' ? `<p class="rev-subgrupo-titulo" style="margin-top:10px;">${esc(sg)}</p>` : ''}
          ${itensSecao.filter(r => (r.subgrupo||'_')===sg).map(r => `
            <div class="briefing-pergunta">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <label style="flex:1;">${esc(r.pergunta)}</label>
                <div style="display:flex;gap:8px;flex-shrink:0;">
                  <button class="edit-link" onclick="editarPerguntaBriefing('${r.id}')">editar</button>
                  <button class="remove-link" onclick="excluirPerguntaBriefing('${r.id}')">×</button>
                </div>
              </div>
              <textarea rows="2" onblur="salvarRespostaBriefing('${r.id}', this.value)" placeholder="Resposta...">${esc(r.resposta||'')}</textarea>
            </div>`).join('')}
        `).join('')}
      </div>
    </details>`;
  }).join('');

  cont.innerHTML = cabecalho + corpo;
  if(buscaBriefingAtual.trim().length >= 2) filtrarBriefing(buscaBriefingAtual);
}

function mudarModoBriefing(modo){
  modoBriefingAtual = modo;
  loadBriefing();
}

function imprimirBriefing(){
  if(!dadosProjetoAtual) return;
  const respostas = (window._briefingRespostas||[]).filter(r => r.resposta && r.resposta.trim());
  const secoes = [...new Set(respostas.map(r => r.secao))];
  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`Briefing — ${esc(dadosProjetoAtual.nome)}`, `    <h1>Briefing</h1>
    <p style="color:#5C554C;">${esc(dadosProjetoAtual.nome)}</p>
    ${secoes.map(secao => `
      <h2>${esc(secao)}</h2>
      ${respostas.filter(r => r.secao===secao).map(r => `<p class="q">${esc(r.pergunta)}</p><p class="a">${esc(r.resposta)}</p>`).join('')}
    `).join('')}
    
    `, `p.q{font-size:12.5px;color:#5C554C;margin:12px 0 0;}p.a{font-size:14px;margin:2px 0 0;white-space:pre-wrap;}`));
  janela.document.close();
}

function abrirSelecaoBriefing(){
  const html = `
    <p class="label" style="margin-bottom:6px;">Quais seções esse projeto precisa?</p>
    <p class="muted" style="margin-top:0;margin-bottom:14px;">Desmarca o que não se aplica (ex: apartamento não tem Fachada nem Jardim Externo) — dá pra ajustar depois também.</p>
    <div id="listaSelecaoBriefing" style="max-height:320px;overflow-y:auto;margin-bottom:16px;"></div>
    <div class="form-actions">
      <button class="btn" onclick="confirmarIniciarBriefing()">Gerar briefing com as seções marcadas</button>
      <button class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
    </div>
  `;
  abrirModal(html);
  const secoesUnicas = [...new Set(BRIEFING_TEMPLATE.map(g => g[0]))];
  document.getElementById('listaSelecaoBriefing').innerHTML = secoesUnicas.map(s => `
    <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-size:13.5px;">
      <input type="checkbox" class="check-secao-briefing" value="${esc(s)}" checked style="width:16px;height:16px;accent-color:var(--terracotta);" />
      ${esc(s)}
    </label>`).join('');
}

function abrirAdicionarSecaoBriefing(){
  const secoesAtuais = new Set((window._briefingRespostas||[]).map(r => r.secao));
  const secoesFaltando = [...new Set(BRIEFING_TEMPLATE.map(g => g[0]))].filter(s => !secoesAtuais.has(s));

  if(secoesFaltando.length===0){
    alert('Todas as seções do modelo já estão nesse briefing. Se precisar de uma variação (ex: outro quarto), usa "duplicar seção" dentro da seção parecida.');
    return;
  }

  abrirModal(`
    <p class="label" style="margin-bottom:6px;">Adicionar seção que ficou de fora</p>
    <p class="muted" style="margin-top:0;margin-bottom:14px;">Marca a(s) que você esqueceu de incluir — as perguntas padrão dela entram no briefing desse projeto.</p>
    <div id="listaSecoesFaltando" style="max-height:320px;overflow-y:auto;margin-bottom:16px;">
      ${secoesFaltando.map(s => `
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-size:13.5px;">
          <input type="checkbox" class="check-secao-faltando" value="${esc(s)}" style="width:16px;height:16px;accent-color:var(--terracotta);" />
          ${esc(s)}
        </label>`).join('')}
    </div>
    <div class="form-actions">
      <button class="btn" onclick="confirmarAdicionarSecaoBriefing()">Adicionar seção(ões) marcada(s)</button>
      <button class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
    </div>
  `);
}

async function confirmarAdicionarSecaoBriefing(){
  const secoesEscolhidas = Array.from(document.querySelectorAll('.check-secao-faltando:checked')).map(c => c.value);
  if(secoesEscolhidas.length===0){ alert('Marca pelo menos uma seção.'); return; }

  let ordem = Date.now();
  const linhas = [];
  BRIEFING_TEMPLATE.forEach(([secao, subgrupo, perguntas]) => {
    if(!secoesEscolhidas.includes(secao)) return;
    perguntas.forEach(pergunta => {
      linhas.push({ projeto_id: projetoAtualId, secao, subgrupo, pergunta, ordem: ordem++ });
    });
  });
  const resultado = await sb.from('briefing_respostas').insert(linhas);
  if(checarErro(resultado, 'adicionar seção')) return;
  fecharModalEditar();
  loadBriefing();
}

async function confirmarIniciarBriefing(){
  const secoesEscolhidas = Array.from(document.querySelectorAll('.check-secao-briefing:checked')).map(c => c.value);
  if(secoesEscolhidas.length===0){ alert('Marca pelo menos uma seção.'); return; }

  let ordem = 0;
  const linhas = [];
  BRIEFING_TEMPLATE.forEach(([secao, subgrupo, perguntas]) => {
    if(!secoesEscolhidas.includes(secao)) return;
    perguntas.forEach(pergunta => {
      linhas.push({ projeto_id: projetoAtualId, secao, subgrupo, pergunta, ordem: ordem++ });
    });
  });
  const resultado = await sb.from('briefing_respostas').insert(linhas);
  if(checarErro(resultado, 'iniciar briefing')) return;
  fecharModalEditar();
  loadBriefing();
}

async function renomearSecaoBriefing(secaoAtual){
  const novoNome = prompt('Novo nome pra essa seção:', secaoAtual);
  if(!novoNome || !novoNome.trim() || novoNome.trim()===secaoAtual) return;
  const resultado = await sb.from('briefing_respostas').update({ secao: novoNome.trim() }).eq('projeto_id', projetoAtualId).eq('secao', secaoAtual);
  if(checarErro(resultado, 'renomear seção')) return;
  loadBriefing();
}

async function editarPerguntaBriefing(id){
  const item = (window._briefingRespostas||[]).find(r => r.id===id);
  if(!item) return;
  const novoTexto = prompt('Editar pergunta:', item.pergunta);
  if(novoTexto===null || !novoTexto.trim()) return;
  const resultado = await sb.from('briefing_respostas').update({ pergunta: novoTexto.trim() }).eq('id', id);
  if(checarErro(resultado, 'editar pergunta')) return;
  loadBriefing();
}

async function excluirPerguntaBriefing(id){
  if(!confirm('Remover essa pergunta desse projeto? Só afeta esse projeto, o modelo padrão continua igual pros próximos.')) return;
  await sb.from('briefing_respostas').delete().eq('id', id);
  loadBriefing();
}

async function adicionarPerguntaBriefing(secao, subgrupo){
  const pergunta = prompt('Nova pergunta:');
  if(!pergunta || !pergunta.trim()) return;
  const resultado = await sb.from('briefing_respostas').insert({
    projeto_id: projetoAtualId, secao, subgrupo, pergunta: pergunta.trim(), ordem: Date.now(),
  });
  if(checarErro(resultado, 'adicionar pergunta')) return;
  loadBriefing();
}

async function duplicarSecaoBriefing(secaoAtual){
  const novoNome = prompt('Nome da nova seção (ex: "Quarto de Hóspedes 2"):', `${secaoAtual} (cópia)`);
  if(!novoNome || !novoNome.trim()) return;
  const itensOrigem = (window._briefingRespostas||[]).filter(r => r.secao===secaoAtual);
  const linhas = itensOrigem.map((r, i) => ({
    projeto_id: projetoAtualId, secao: novoNome.trim(), subgrupo: r.subgrupo, pergunta: r.pergunta, ordem: Date.now()+i,
  }));
  const resultado = await sb.from('briefing_respostas').insert(linhas);
  if(checarErro(resultado, 'duplicar seção')) return;
  loadBriefing();
}

async function salvarRespostaBriefing(id, texto){
  const r = await sb.from('briefing_respostas').update({ resposta: texto }).eq('id', id);
  if(checarErro(r, 'salvar resposta do briefing')) return;
}

/* ================= CHECKLIST DE ARMÁRIOS (modelo pronto) ================= */
const CHECKLIST_ARMARIO_TEMPLATE = [
  ["Armário Dele", [
    ["Cueca", ["Gaveta"]],
    ["Meia", ["Gaveta"]],
    ["Pijama", ["Gaveta"]],
    ["Roupa de praia", ["Gaveta", "Caixa"]],
    ["Bermudas", ["Gaveta", "Prateleira", "Pendurada"]],
    ["Roupa fitness", ["Gaveta", "Prateleira", "Pendurada"]],
    ["Calça jeans", ["Pendurada", "Prateleira (dobrada)"]],
    ["Camisetas", ["Pendurada", "Prateleira (dobrada)", "Gaveta"]],
    ["Camisas", ["Pendurada"]],
    ["Calça social", ["Pendurada"]],
    ["Blazer", ["Pendurada"]],
    ["Colete", ["Pendurada", "Prateleira (dobrada)"]],
    ["Terno", ["Pendurada"]],
    ["Casaco/Jaqueta", ["Pendurada", "Prateleira (dobrada)"]],
    ["Blusão/Suéter", ["Prateleira (dobrada)"]],
    ["Cintos", ["Gaveta", "Caixa", "Pendurado"]],
    ["Cachecol", ["Gaveta", "Caixa", "Pendurado"]],
    ["Óculos/Relógio", ["Gaveta", "Caixa"]],
    ["Chapéu", ["Gaveta", "Caixa", "Pendurado"]],
    ["Sapatos/Coturnos", ["Sapateiro", "Caixa"]],
    ["Tênis", ["Sapateiro", "Caixa"]],
    ["Roupa de cama", ["Gaveta", "Prateleira (dobrada)"]],
    ["Toalha", ["Gaveta", "Prateleira (dobrada)"]],
    ["Mala", ["Prateleira"]],
  ]],
  ["Armário Dela", [
    ["Calcinha", ["Gaveta"]],
    ["Sutiã", ["Gaveta"]],
    ["Meia", ["Gaveta"]],
    ["Biquíni/Maiô", ["Gaveta", "Caixa"]],
    ["Saída de praia", ["Gaveta", "Pendurada", "Caixa"]],
    ["Roupa fitness", ["Gaveta", "Prateleira"]],
    ["Calça", ["Pendurada", "Prateleira (dobrada)", "Gaveta"]],
    ["Saias", ["Pendurada", "Prateleira (dobrada)", "Gaveta"]],
    ["Shorts/Bermudas", ["Pendurada", "Prateleira (dobrada)", "Gaveta"]],
    ["Camiseta curta", ["Pendurada", "Prateleira (dobrada)", "Gaveta"]],
    ["Camiseta manga longa", ["Pendurada", "Prateleira (dobrada)", "Gaveta"]],
    ["Camisa", ["Pendurada", "Gaveta"]],
    ["Blusa/Top", ["Pendurada", "Prateleira (dobrada)", "Gaveta"]],
    ["Blazer", ["Pendurada"]],
    ["Casaco/Jaqueta", ["Pendurada", "Prateleira (dobrada)"]],
    ["Blusão/Suéter", ["Prateleira (dobrada)"]],
    ["Vestido", ["Pendurada", "Prateleira (dobrada)"]],
    ["Coletes/Paetês", ["Pendurada", "Prateleira (dobrada)"]],
    ["Acessórios", ["Gaveta", "Caixa"]],
    ["Cintos", ["Gaveta", "Caixa", "Pendurada"]],
    ["Bolsa", ["Gaveta", "Pendurada", "Prateleira"]],
    ["Clutch/Carteiras", ["Gaveta", "Caixa", "Prateleira"]],
    ["Lenços", ["Gaveta", "Caixa", "Pendurada"]],
    ["Óculos/Relógios", ["Gaveta", "Caixa"]],
    ["Chapéu", ["Gaveta", "Caixa", "Pendurada"]],
    ["Sapatos/Sandálias", ["Sapateiro", "Caixa", "Gaveta"]],
    ["Botas", ["Sapateiro", "Caixa", "Gaveta"]],
    ["Pijama", ["Gaveta", "Prateleira (dobrada)"]],
    ["Roupa de cama", ["Gaveta", "Prateleira (dobrada)"]],
    ["Toalha", ["Gaveta", "Prateleira (dobrada)"]],
    ["Mala", ["Prateleira"]],
  ]],
];

/* ================= CONTRATO (a partir do modelo padrão da SAMI) ================= */
function valorPorExtenso(valor){
  valor = Number(valor) || 0;
  const inteiro = Math.floor(valor);
  const centavos = Math.round((valor - inteiro) * 100);
  const unidades = ['zero','um','dois','três','quatro','cinco','seis','sete','oito','nove'];
  const dezDezenove = ['dez','onze','doze','treze','catorze','quinze','dezesseis','dezessete','dezoito','dezenove'];
  const dezenas = ['','','vinte','trinta','quarenta','cinquenta','sessenta','setenta','oitenta','noventa'];
  const centenas = ['','cento','duzentos','trezentos','quatrocentos','quinhentos','seiscentos','setecentos','oitocentos','novecentos'];

  function centenaPorExtenso(n){
    if(n===0) return '';
    if(n===100) return 'cem';
    const partes = [];
    const c = Math.floor(n/100), resto = n%100;
    if(c>0) partes.push(centenas[c]);
    if(resto>0){
      if(resto<10) partes.push(unidades[resto]);
      else if(resto<20) partes.push(dezDezenove[resto-10]);
      else {
        const d = Math.floor(resto/10), u = resto%10;
        partes.push(u>0 ? `${dezenas[d]} e ${unidades[u]}` : dezenas[d]);
      }
    }
    return partes.join(' e ');
  }
  function grupoPorExtenso(n, singular, plural){
    if(n===0) return '';
    if(n===1) return `um ${singular}`;
    return `${centenaPorExtenso(n)} ${plural}`;
  }

  const milhoes = Math.floor(inteiro/1000000);
  const milhares = Math.floor((inteiro%1000000)/1000);
  const restoFinal = inteiro%1000;
  const grupos = [];
  if(milhoes>0) grupos.push(grupoPorExtenso(milhoes,'milhão','milhões'));
  if(milhares>0) grupos.push(milhares===1 ? 'mil' : `${centenaPorExtenso(milhares)} mil`);
  if(restoFinal>0) grupos.push(centenaPorExtenso(restoFinal));

  let textoInteiro;
  if(grupos.length===0) textoInteiro = 'zero';
  else if(grupos.length===1) textoInteiro = grupos[0];
  else {
    const ultima = grupos[grupos.length-1];
    const anteriores = grupos.slice(0,-1);
    const conector = (restoFinal>0 && restoFinal<100) ? ' e ' : ', ';
    textoInteiro = anteriores.join(', ') + conector + ultima;
  }

  let resultado = `${textoInteiro} ${inteiro===1?'real':'reais'}`;
  if(centavos>0){
    resultado += ` e ${centenaPorExtenso(centavos) || unidades[centavos]} centavo${centavos===1?'':'s'}`;
  }
  return resultado;
}

/* Contratos ficam fora do sistema (PDF assinado em Anexos ou na pasta do OneDrive).
   Aqui só: o atalho da pasta e os contratos que já tinham sido gerados por aqui (reimprimir). */
async function loadContratosFora(){
  const alvo = document.getElementById('blocoContratos');
  if(!alvo) return;
  const [{ data: contratosExistentes }, { data: parcelas }, { data: configData }] = await Promise.all([
    sb.from('contratos').select('*').eq('projeto_id', projetoAtualId).order('criado_em',{ascending:false}),
    sb.from('financeiro_parcelas').select('descricao,valor,vencimento,forma_pagamento').eq('projeto_id', projetoAtualId).order('vencimento'),
    sb.from('config_financeiro').select('link_pasta_contratos').eq('id', 1).maybeSingle(),
  ]);
  window._contratosProjeto = contratosExistentes || [];
  window._parcelasContrato = parcelas || [];

  const linkPasta = configData?.link_pasta_contratos || '';
  const antigos = contratosExistentes || [];
  alvo.innerHTML = `
    <p class="label" style="margin:0 0 6px;">Contratos</p>
    <p class="muted" style="font-size:12.5px;margin:0 0 12px;">O contrato fica fora do sistema. Guarde o PDF assinado em Anexos (acima) ou na pasta do OneDrive.</p>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
      ${linkPasta ? `<a href="${esc(linkPasta)}" target="_blank" rel="noopener" class="btn-ghost" style="border:1px solid var(--line);border-radius:9px;font-size:12px;padding:6px 12px;text-decoration:none;color:var(--ink);">Abrir pasta no OneDrive</a>` : ''}
      <button class="btn-ghost" style="font-size:11.5px;padding:0;" onclick="editarLinkPastaContratos()">${linkPasta?'trocar link da pasta':'+ vincular pasta do OneDrive'}</button>
    </div>
    ${antigos.length > 0 ? `
      <p class="label" style="margin:18px 0 8px;">Gerados antes pelo sistema</p>
      ${antigos.map(c => `
        <div class="quicklink-item">
          <span style="cursor:pointer;" onclick="reimprimirContrato('${c.id}')">Contrato${c.numero_contrato?` nº ${esc(c.numero_contrato)}`:''} — ${esc(c.cliente_nome||'')}</span>
          <span style="display:flex;gap:10px;align-items:center;">
            <button class="edit-link" onclick="reimprimirContrato('${c.id}')">PDF</button>
            <button class="edit-link" onclick="baixarContratoWord('${c.id}')">Word</button>
            <span class="badge line">${c.data_contrato?fmtDataBR(c.data_contrato):''}</span>
          </span>
        </div>`).join('')}` : ''}`;
}

async function editarLinkPastaContratos(){
  const { data: cfg } = await sb.from('config_financeiro').select('link_pasta_contratos').eq('id',1).maybeSingle();
  const atual = cfg?.link_pasta_contratos || '';
  const novo = prompt('Cole o link da pasta de contratos no OneDrive:\n(no OneDrive: abra a pasta → Compartilhar → Copiar link)', atual);
  if(novo===null) return;
  const resultado = await sb.from('config_financeiro').update({ link_pasta_contratos: novo.trim() || null }).eq('id', 1);
  if(checarErro(resultado, 'salvar link da pasta')) return;
  loadContratosFora();
}

function reimprimirContrato(id){
  const c = (window._contratosProjeto||[]).find(x => x.id===id);
  if(!c) return;
  imprimirContrato(c, window._parcelasContrato||[]);
}

function formatarParcelasContrato(parcelas){
  if(!parcelas || parcelas.length===0){
    return '<p>(Nenhuma parcela lançada em Financeiro pra esse projeto ainda — lança as parcelas na aba Financeiro do projeto pra elas aparecerem aqui automaticamente.)</p>';
  }
  return '<p>Parcelando-se os pagamentos em valores fixos:</p><ul>' +
    parcelas.map(p => `<li>${esc(p.descricao||'Parcela')} – ${fmtMoeda(p.valor)} (${valorPorExtenso(p.valor)}) – ${fmtDataBR(p.vencimento)}${p.forma_pagamento?` via ${esc(p.forma_pagamento)}`:''};</li>`).join('') +
    '</ul>';
}

function montarHTMLContrato(c, parcelas){
  const dataC = new Date(c.data_contrato+'T00:00:00');
  const dataExtenso = `${String(dataC.getDate()).padStart(2,'0')} de ${MESES[dataC.getMonth()].toLowerCase()} de ${dataC.getFullYear()}`;
  return docHTML(`Contrato — ${esc(c.cliente_nome)}`, `    <h1>CONTRATO DE ELABORAÇÃO DE PROJETO DE ARQUITETURA DE INTERIORES${c.numero_contrato ? ` — Nº ${esc(c.numero_contrato)}` : ''}</h1>

    <p>Pelo presente instrumento particular, de um lado ${esc(c.cliente_nome)}${c.cliente_cpf?`, CPF n° ${esc(c.cliente_cpf)}`:''}${c.cliente_rg?`, RG n° ${esc(c.cliente_rg)}`:''}, doravante denominado simplesmente CONTRATANTE, e, de outro, a Arquiteta Mirella Sacha Matilde, inscrito no Conselho de Arquitetura e Urbanismo - CAU sob o nºA277813-0, CPF nº 455.196.998-28, RG nº 39.084.204-7 e, a Arquiteta Sabrina Coelho Alves de Andrade, inscrito no Conselho de Arquitetura e Urbanismo – CAU sob o n°A289541-2, CPF n°450.757.698-96, RG n°46.662.536-4, com escritório profissional online, intitulado SAMI Arquitetura, doravante denominado simplesmente CONTRATADO, têm, entre si, como justo e acertado o seguinte:</p>

    <h2>Cláusula 1ª - Do objeto</h2>
    <p>O CONTRATANTE ajusta com o CONTRATADO a ${esc(c.descricao_objeto || '')}</p>

    <h2>Cláusula 2ª - Da especificação do serviço</h2>
    <p>O projeto é a atividade que envolve a materialização dos meios através dos princípios técnicos, visando a consecução de um objetivo, adequando-se aos recursos disponíveis e às alternativas que conduzem à viabilidade de decisão.</p>
    <p>O projeto de arquitetura de interiores, ora contratado contempla o escopo de trabalho relacionado abaixo:</p>
    <p>${esc(c.escopo_projeto || '')}</p>

    <h2>Cláusula 3ª - Dos honorários do contratado</h2>
    <p>Para execução dos serviços descritos neste contrato, será devida pelo CONTRATANTE a importância de ${fmtMoeda(c.valor_honorarios)} (${valorPorExtenso(c.valor_honorarios)}), referente ao desenvolvimento do Projeto Completo.</p>

    <h2>Cláusula 4ª - Da forma de pagamento</h2>
    <p>I. Os honorários definidos acima serão pagos nas seguintes condições:</p>
    ${formatarParcelasContrato(parcelas)}
    ${c.valor_rrt ? `<p>II. RRT para início das obras contratado a parte no valor de ${fmtMoeda(c.valor_rrt)}.</p>` : ''}
    <p>Conta para depósito Agência 0001 - CC 41399104-3 Banco 290 – Pag Seguro ou transferência PIX pelo e-mail samiarquitetura@gmail.com, sendo a mesma conta.</p>

    <h2>Cláusula 5ª - Do reajuste</h2>
    <p>No caso de ser efetuada qualquer interrupção ou atraso nos serviços contratados, em decorrência de motivos alheios à vontade do CONTRATADO, fica acordado que, quando do reinício destes, o preço estabelecido supracitado, deverá ser reajustado conforme o índice financeiro em 10% de modo a manter-se o equilíbrio econômico-financeiro da relação, respeitando-se o valor do contrato expresso acima.</p>

    <h2>Cláusula 6ª - Do atraso</h2>
    <p>Caso os pagamentos não sejam efetuados nos prazos e modos estipulados neste Contrato, sobre as parcelas em mora incidirão multa de 2% (dois por cento), mais juros de 1% ao mês, e após 30 dias de atraso sem justificativa o nome do CONTRATANTE irá para protesto. O CONTRATADO não ficará obrigado a dar continuidade ao serviço, enquanto durar o atraso nos pagamentos.</p>

    <h2>Cláusula 7ª - Do comprovante de recebimento de honorários</h2>
    <p>Será fornecido um recibo para comprovação do recebimento de cada parcela referente a este contrato.</p>

    <h2>Cláusula 8ª - Dos prazos para entrega dos serviços</h2>
    <p>1ª etapa - estudos preliminares: prazo estipulado ${c.prazo_ep} dias úteis, após reunião de briefing;
2ª etapa - anteprojeto: prazo até dia ${c.prazo_ap} dias úteis, o mesmo é iniciado logo após as aprovações de layout dos estudos preliminares, podendo esta data ser antecipada dependendo do volume de alterações que serão realizadas nessa etapa;
3ª etapa - projeto para execução: prazo até ${c.prazo_pe} dias úteis, para elaboração de todos os desenhos para orçamento e execução de toda a obra;*</p>
    <p style="font-size:11.5px;color:#5C554C;">*Datas não especificadas, por conta da reunião de briefing, após ser definido, será enviado um cronograma para os clientes com as datas especificadas.</p>

    <h2>Cláusula 9ª – Das visitas técnicas</h2>
    <p>As visitas técnicas, quando contratadas, serão realizadas mediante agendamento prévio, com antecedência mínima de 5 (cinco) dias úteis, e de acordo com a disponibilidade de agenda do CONTRATADO.</p>
    <p>Cada visita técnica terá duração aproximada de 01 (uma) hora.</p>

    <h2>Cláusula 10ª - Das disposições gerais</h2>
    <p><b>DOCUMENTOS:</b> serão fornecidos pelo CONTRATANTE todos os elementos necessários ao eficiente desempenho profissional do CONTRATADO.</p>
    <p><b>MODIFICAÇÕES:</b> quando o CONTRATANTE solicitar modificações em trabalhos correspondentes a etapas já concluídas e entregues, deverão estas ser objeto de novo contrato, e o valor de remuneração poderá ser calculado em Horas Técnicas (HT) R$ 150,00.</p>
    <p><b>UTILIZAÇÃO DO PROJETO:</b> o projeto, ou qualquer uma de suas partes, somente poderá ser utilizado para o fim e o local indicados nos documentos e desenhos apresentados.</p>
    <p><b>ORÇAMENTOS:</b> caso solicitado, o CONTRATADO poderá orçar para o CONTRATANTE a elaboração de projetos complementares, não abrangidos nesta proposta. Neste caso será considerado serviço agregado.</p>
    <p><b>DESPESAS:</b> esta proposta não inclui o pagamento de taxas e emolumentos de Cartório, Prefeitura e outros. Quando ocorrerem estas, o CONTRATANTE as reembolsará, sendo tais pagamentos independentes dos previstos acima.</p>
    <p>Observação: o CONTRATANTE reembolsará as despesas de deslocamento (transporte, alimentação e hospedagem) para serviços prestados fora de seu perímetro de atuação.</p>
    <p><b>PUBLICIDADE:</b> qualquer matéria de publicidade ou propaganda com imagens gráficas e/ ou fotográficas, relacionada com o produto desta proposta, deverá fazer menção destacada do nome do CONTRATADO e autor do projeto de arquitetura de interiores. O CONTRATADO também tem o direito de utilizar o objeto desta proposta para promoção própria, conforme sua conveniência, (Lei Federal nº 12.378/2010; Lei de Direito Autoral nº 9.610/98, Resolução CAU/BR nº 67 e Resolução CAU/BR nº 75).</p>
    <p><b>RESPEITO AO DIREITO AUTORAL:</b> De acordo com a Lei nº 12.378/2010 (art. 16) e a Lei Federal nº 9.610/1998 (Lei de Direitos Autorais), o CONTRATADO se compromete a obter, quando necessário, as autorizações por escrito de outros autores envolvidos, para garantir o desenvolvimento do projeto contratado. Essas autorizações, quando existirem, farão parte deste contrato.</p>
    <p>Caso os trabalhos sejam interrompidos nas etapas iniciais (estudo preliminar ou anteprojeto), o CONTRATANTE não está autorizado a executar, total ou parcialmente, o projeto desenvolvido, sem a autorização prévia e por escrito do CONTRATADO.</p>
    <p>Após a conclusão completa das três etapas contratadas, o CONTRATANTE terá o direito de executar o projeto com o profissional ou empresa de sua preferência. Entretanto, não é permitido realizar alterações no projeto, salvo adaptações necessárias, que deverão ser previamente comunicadas e autorizadas pela arquiteta responsável.</p>
    <p><b>RESPONSABILIDADE:</b> o CONTRATADO é responsável exclusivamente pela elaboração do projeto, não se responsabilizando pela execução da obra, mão de obra, custos, prazos, materiais, fornecedores ou segurança do trabalho.</p>
    <p><b>ALTERAÇÕES NÃO AUTORIZADAS:</b> quaisquer alterações realizadas sem anuência formal descaracterizam o projeto e isentam o CONTRATADO de responsabilidade técnica, civil ou financeira.</p>
    <p><b>VISITAS:</b> quando previstas em proposta, deverão ser agendadas com antecedência mínima de 5 dias úteis e estão sujeitas à disponibilidade de agenda.</p>
    <p><b>RESCISÃO:</b> o contrato poderá ser rescindido por qualquer das partes mediante comunicação por escrito. Em caso de rescisão pelo CONTRATANTE, os valores pagos não serão reembolsáveis, sendo devidos os serviços já executados. Em caso de rescisão pelo CONTRATADO, serão entregues os materiais correspondentes às etapas pagas.</p>

    <h2>Cláusula II - Do foro</h2>
    <p>Fica eleito o foro do Município de ${esc(c.cidade_foro)}, para a solução de questões oriundas do presente contrato, renunciando as partes a qualquer outro a que, porventura, tenham ou possam vir a ter direito.</p>

    <p>E, por estarem assim, justos e contratados, firmam o presente instrumento em duas vias de igual teor e forma.</p>
    <p>${esc(c.cidade_foro)}, ${dataExtenso}.</p>

    <div class="assinaturas">
      <div class="linha-assinatura">CONTRATANTE<br>${esc(c.cliente_nome)}</div>
      <div class="linha-assinatura">CONTRATADA<br>Mirella Sacha Matilde<br>SAMI Arquitetura</div>
      <div class="linha-assinatura">CONTRATADA<br>Sabrina Coelho Alves de Andrade<br>SAMI Arquitetura</div>
    </div>
    
    `, `p,li{font-size:13px;text-align:justify;white-space:pre-wrap;}
ul{margin:6px 0;padding-left:20px;}
.assinaturas{margin-top:70px;display:flex;flex-direction:column;gap:50px;}
.linha-assinatura{border-top:1px solid #999;width:340px;padding-top:6px;font-size:12.5px;text-align:center;}
h1{font-size:18px;}`);
}

function imprimirContrato(c, parcelas){
  const janela = window.open('', '_blank');
  janela.document.write(montarHTMLContrato(c, parcelas));
  janela.document.close();
}

/* Baixa o contrato como arquivo que o Word abre (pra editar no Word Online / OneDrive) */
function baixarContratoWord(id){
  const c = (window._contratosProjeto||[]).find(x => x.id===id);
  if(!c) return;
  const html = montarHTMLContrato(c, window._parcelasContrato||[]);
  const blob = new Blob(['\ufeff', html], { type:'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const nomeLimpo = (c.cliente_nome||'contrato').replace(/[^a-zA-Z0-9 ]/g,'').trim().replace(/\s+/g,'-');
  link.download = `contrato-${c.numero_contrato||''}-${nomeLimpo}.doc`;
  link.click();
  URL.revokeObjectURL(url);
}

/* ================= RECIBO DE PAGAMENTO ================= */
async function imprimirRecibo(parcelaId){
  const { data: p } = await sb
    .from('financeiro_parcelas')
    .select('descricao,valor,vencimento,data_pagamento,forma_pagamento,projetos(nome,clientes(nome_completo,cpf))')
    .eq('id', parcelaId)
    .single();
  if(!p) return;

  const dataPg = p.data_pagamento ? new Date(p.data_pagamento+'T00:00:00') : new Date();
  const dataExtenso = `${String(dataPg.getDate()).padStart(2,'0')} de ${MESES[dataPg.getMonth()].toLowerCase()} de ${dataPg.getFullYear()}`;
  const nomeCliente = p.projetos?.clientes?.nome_completo || '';
  const nomeProjeto = p.projetos?.nome || '';

  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`Recibo — ${esc(nomeCliente)}`, `    <h1>RECIBO DE PAGAMENTO</h1>

    <p>Recebi de <b>${esc(nomeCliente)}</b> a importância de:</p>
    <p class="valor-destaque">${fmtMoeda(p.valor)}<br><span style="font-size:13px;font-weight:400;">(${valorPorExtenso(p.valor)})</span></p>
    <p>Referente a: <b>${esc(p.descricao || 'Parcela')}</b>${nomeProjeto ? ` — projeto ${esc(nomeProjeto)}` : ''}${p.vencimento ? ` · vencimento ${fmtDataBR(p.vencimento)}` : ''}.</p>
    ${p.projetos?.clientes?.cpf ? `<p>CPF: ${esc(p.projetos.clientes.cpf)}</p>` : ''}
    ${p.forma_pagamento ? `<p>Forma de pagamento: ${esc(p.forma_pagamento)}.</p>` : ''}
    <p>Para maior clareza, firmamos o presente recibo, dando plena e total quitação do valor acima referido.</p>

    <p style="margin-top:30px;">${esc(cidadeDocumento())}, ${dataExtenso}.</p>

    ${assinaturaEscritorioHTML()}
    
    `, `p{font-size:14px;text-align:justify;}
.valor-destaque{font-size:22px;font-weight:700;text-align:center;margin:24px 0;font-family:'Space Grotesk',Arial,sans-serif;}
.assinatura{margin-top:70px;border-top:1px solid #999;width:340px;padding-top:8px;font-size:13px;text-align:center;margin-left:auto;margin-right:auto;}`));
  janela.document.close();
}

/* ================= TERMO DE ACEITE FINAL + AUTORIZAÇÃO DE USO DE IMAGEM ================= */
async function gerarTermoFinal(){
  if(!dadosProjetoAtual) return;
  const p = dadosProjetoAtual;
  const nomeCliente = p.clientes?.nome_completo || p.cliente || '(cliente não vinculado)';
  const base = await dadosBaseParaTermo();
  const hoje = new Date();
  const dataExtenso = `${String(hoje.getDate()).padStart(2,'0')} de ${MESES[hoje.getMonth()].toLowerCase()} de ${hoje.getFullYear()}`;
  const itensEntrega = LISTA_ENTREGAS_PADRAO_FINALIZACAO.split('\n').map(i=>i.trim()).filter(Boolean);

  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`Termo de Aceite e Finalização — ${esc(p.nome)}`, `    <h1>TERMO DE ACEITE E FINALIZAÇÃO DE PROJETO</h1>
    <p><strong>Projeto:</strong> ${esc(p.nome)}</p>
    <p><strong>Contratante:</strong> ${esc(base.clienteNome || nomeCliente)}${base.clienteCpf ? ` · CPF ${esc(base.clienteCpf)}` : ''} &nbsp;·&nbsp; <strong>Contrato nº:</strong> ${esc(base.numero || '____')}</p>
    <p>Conforme contrato nº ${esc(base.numero || '____')}${base.data ? `, datado em ${dataContratoExtenso(base.data)}` : ''} e demais solicitações aprovadas, as partes ${esc(base.clienteNome || nomeCliente)}, denominado(s) CONTRATANTE, e SAMI Arquitetura e Interiores, denominado simplesmente CONTRATADO, concordam que o projeto foi concluído com a execução e entrega de todas as fases e tarefas definidas no contrato.</p>
    <p>O CONTRATANTE informa que, dando-se a finalização do projeto, recebeu todo o material, sendo ele:</p>
    <ul>${itensEntrega.map(i=>`<li>${esc(i)}</li>`).join('')}</ul>
    <p>As partes declaram ainda estar cientes de que, tendo a entrega sido devidamente realizada, estão encerradas as atividades de projeto referentes a esse espaço, portanto não serão realizadas nenhum tipo de modificação dentro desse pacote de projeto. Caso sejam necessárias quaisquer alterações, será realizado novo contrato.</p>
    <p>O contratante declara também estar ciente de que, não sendo a CONTRATADA contratada para gerenciar ou acompanhar diretamente a obra, a CONTRATADA fará, conforme contrato, 1 visita técnica de até 1 hora durante o período de obra, e que além desse serviço quaisquer atividades solicitadas pelo contratante, sejam elas visitas ou possíveis alterações de projeto, serão objeto de um contrato à parte. A visita tem prazo máximo de 3 meses, a contar da data de hoje, para acontecer, e deverá ser agendada com no mínimo 48h de antecedência da data pretendida. As mesmas poderão ser realizadas no período que compreende das 9:00h às 11:30h e das 13:30h às 17:00h, de segunda a sexta-feira, exceto feriados.</p>
    <p>A visita para ambientação e fotografia dos ambientes será agendada após a conclusão da obra, em comum acordo entre as partes, considerando a disponibilidade dos clientes e da equipe SAMI Arquitetura e Interiores, sempre dentro do horário comercial.</p>
    <p>Ao aprovar este termo pelo link, as partes dão por encerradas as fases do projeto.</p>
    <p style="margin-top:30px;">${esc(cidadeDocumento())}, ${dataExtenso}.</p>
    <div class="assinatura">Assinatura do cliente<br>${esc(base.clienteNome || nomeCliente)}</div>
    ${assinaturaEscritorioHTML()}
    `, `p{font-size:14px;text-align:justify;}li{font-size:14px;line-height:1.7;}
.assinatura{margin-top:70px;border-top:1px solid #999;width:340px;padding-top:8px;font-size:13px;text-align:center;margin-left:auto;margin-right:auto;}`));
  janela.document.close();
}
async function marcarTermoFinalAssinado(){
  const resultado = await sb.from('projetos').update({ termo_final_status:'assinado', termo_final_data: dataLocalISO() }).eq('id', projetoAtualId);
  if(checarErro(resultado, 'marcar termo final')) return;
  loadProjetoDetalhe(projetoAtualId);
}

async function gerarAutorizacaoImagem(){
  if(!dadosProjetoAtual) return;
  const p = dadosProjetoAtual;
  const nomeCliente = p.clientes?.nome_completo || p.cliente || '(cliente não vinculado)';
  const hoje = new Date();
  const dataExtenso = `${String(hoje.getDate()).padStart(2,'0')} de ${MESES[hoje.getMonth()].toLowerCase()} de ${hoje.getFullYear()}`;

  const janela = window.open('', '_blank');
  janela.document.write(docHTML(`Autorização de Uso de Imagem — ${esc(p.nome)}`, `    <h1>AUTORIZAÇÃO DE USO DE IMAGEM</h1>
    <p><b>Projeto:</b> ${esc(p.nome)}</p>
    <p><b>Cliente:</b> ${esc(nomeCliente)}</p>
    <p>Eu, ${esc(nomeCliente)}, autorizo a SAMI Arquitetura a utilizar, de forma gratuita e por prazo indeterminado, as imagens fotográficas e/ou audiovisuais do projeto acima identificado, para fins de divulgação profissional em portfólio, redes sociais, site e demais materiais de marketing do escritório.</p>
    <p>Esta autorização está amparada pela Lei Federal nº 12.378/2010 (art. 16) e pela Lei Federal nº 9.610/1998 (Lei de Direitos Autorais), que resguardam ao autor do projeto de arquitetura o direito de utilizar o objeto de sua autoria para promoção própria.</p>
    <p>Fica resguardado o direito do CONTRATANTE de solicitar, a qualquer momento e por escrito, a não utilização de imagens específicas que identifiquem elementos de privacidade pessoal.</p>
    <p style="margin-top:30px;">${esc(cidadeDocumento())}, ${dataExtenso}.</p>
    <div class="assinatura">Assinatura do cliente</div>
    
    `, `p{font-size:14px;text-align:justify;}
.assinatura{margin-top:80px;border-top:1px solid #999;width:340px;padding-top:8px;font-size:13px;text-align:center;}`));
  janela.document.close();
}
async function marcarAutorizacaoImagemAssinada(){
  const resultado = await sb.from('projetos').update({ autorizacao_imagem_status:'assinado', autorizacao_imagem_data: dataLocalISO() }).eq('id', projetoAtualId);
  if(checarErro(resultado, 'marcar autorização de imagem')) return;
  loadProjetoDetalhe(projetoAtualId);
}

/* ================= GERADORES DE TERMO (via aprovação do cliente) ================= */
const LISTA_ENTREGAS_PADRAO_FINALIZACAO = `Planta baixa com layout otimizado + moodboard de referências;
Projeto de iluminação completo;
Projeto de forro de gesso;
Projeto e detalhamento de marmoraria;
Projeto e detalhamento de marcenaria;
Planta de paginação dos revestimentos;
Indicação de mobiliários;
Memorial descritivo de decoração;
Projeto de pintura personalizado;
Imagens 3D realistas;
Indicações de fornecedores parceiros;
Shop list de itens decorativos;
Acompanhamento em 01 loja para definições dos pisos e revestimentos;
Uma visita para alinhamento com os prestadores/construtora antes da construção;
Uma visita no local para ambientação + fotografia;`;

async function dadosBaseParaTermo(){
  const { data: ultimoContrato } = await sb.from('contratos').select('numero_contrato,data_contrato,cliente_nome,cliente_cpf').eq('projeto_id', projetoAtualId).order('criado_em',{ascending:false}).limit(1).maybeSingle();
  let clienteNome = ultimoContrato?.cliente_nome || dadosProjetoAtual?.clientes?.nome_completo || '';
  let clienteCpf = ultimoContrato?.cliente_cpf || '';
  if(!clienteCpf && dadosProjetoAtual?.cliente_id){
    const { data: cli } = await sb.from('clientes').select('nome_completo,cpf').eq('id', dadosProjetoAtual.cliente_id).single();
    if(cli){ clienteNome = clienteNome || cli.nome_completo; clienteCpf = cli.cpf || ''; }
  }
  return {
    numero: ultimoContrato?.numero_contrato || '',
    data: ultimoContrato?.data_contrato || '',
    clienteNome, clienteCpf,
  };
}

function dataContratoExtenso(dataStr){
  if(!dataStr) return '____/____/______';
  const d = new Date(dataStr+'T00:00:00');
  return `${String(d.getDate()).padStart(2,'0')} de ${MESES[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`;
}

async function abrirGeradorTermoAnteprojeto(){
  const base = await dadosBaseParaTermo();
  abrirModal(`
    <p class="label" style="margin-bottom:14px;">Gerar Termo de Finalização do Anteprojeto</p>
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Nº do contrato</label>
    <input id="gtNumeroContrato" value="${esc(base.numero)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Data do contrato</label>
    <input id="gtDataContrato" type="date" value="${esc(base.data)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Cliente</label>
    <input id="gtClienteNome" value="${esc(base.clienteNome)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">CPF</label>
    <input id="gtClienteCpf" value="${esc(base.clienteCpf)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Valor da hora técnica (pra alterações após o início do Executivo)</label>
    <input id="gtValorHT" placeholder="Ex: 150,00" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:16px;" />
    <div class="form-actions">
      <button class="btn" onclick="confirmarGeradorTermoAnteprojeto()">Gerar e preencher aprovação</button>
      <button class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
    </div>
  `);
}

function confirmarGeradorTermoAnteprojeto(){
  const numero = document.getElementById('gtNumeroContrato').value.trim();
  const data = document.getElementById('gtDataContrato').value;
  const nome = document.getElementById('gtClienteNome').value.trim();
  const cpf = document.getElementById('gtClienteCpf').value.trim();
  const valorHT = document.getElementById('gtValorHT').value.trim()
    || (configSistema?.valor_hora_tecnica ? String(configSistema.valor_hora_tecnica).replace('.', ',') : '150,00');

  const texto = `Conforme o Contrato nº ${numero || '____'}, firmado em ${dataContratoExtenso(data)}, e considerando as demais solicitações e definições previamente aprovadas, as partes, Sra./Sr. ${nome}${cpf?` CPF: ${cpf}`:''}, doravante denominada CONTRATANTE, e SAMI Arquitetura e Interiores, doravante denominada CONTRATADA, declaram e concordam que a etapa de Anteprojeto foi concluída e devidamente aprovada pela CONTRATANTE, estando o projeto apto a avançar para a etapa de detalhamento do Projeto Executivo, conforme as condições estabelecidas neste termo.

1. APROVAÇÃO DAS DEFINIÇÕES
Declaro, para os devidos fins, que os ambientes e as definições de layout, conceito e diretrizes do projeto foram apresentados e aprovados, estando o projeto apto a avançar para a etapa de detalhamento do Projeto Executivo.
A partir desta aprovação, o projeto seguirá para o desenvolvimento dos detalhamentos necessários à execução, tomando como base as definições previamente aprovadas.

2. ALTERAÇÕES APÓS O INÍCIO DO PROJETO EXECUTIVO
Após o início da etapa de Projeto Executivo, não serão consideradas alterações de layout, conceito ou demais definições já aprovadas. Eventuais solicitações de alteração feitas a partir desta etapa serão tratadas como serviço adicional.
As alterações solicitadas serão cobradas mediante hora técnica, no valor de R$ ${valorHT} por hora.

3. CIÊNCIA E ACEITE
Ao aprovar este termo pelo link, o(a) cliente declara estar ciente de que as definições aprovadas serão utilizadas como base para o detalhamento do Projeto Executivo e concorda com as condições estabelecidas neste documento.

RESPONSÁVEIS TÉCNICAS
Arquiteta Sabrina Coelho Alves de Andrade — CAU: A289541-2
Arquiteta Mirella Sacha Matilde — CAU: A277813-0`;

  fecharModalEditar();
  preencherFormularioAprovacaoComTexto('termo_anteprojeto', 'Termo de Finalização do Anteprojeto', texto);
}

async function abrirGeradorTermoFinalizacao(){
  const base = await dadosBaseParaTermo();
  abrirModal(`
    <p class="label" style="margin-bottom:14px;">Gerar Termo de Aceite e Finalização de Projeto</p>
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Nº do contrato</label>
    <input id="gtNumeroContrato" value="${esc(base.numero)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Data do contrato</label>
    <input id="gtDataContrato" type="date" value="${esc(base.data)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Contratante(s)</label>
    <input id="gtClienteNome" value="${esc(base.clienteNome)}" placeholder="Ex: Viviane Cristina Cabrera e Henrique dos Santos Pereira" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">CPF</label>
    <input id="gtClienteCpf" value="${esc(base.clienteCpf)}" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Link do Google Drive com o material (opcional)</label>
    <input id="gtLinkDrive" placeholder="https://drive.google.com/..." style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:10px;" />
    <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Material entregue (um item por linha — ajusta conforme o pacote desse projeto)</label>
    <textarea id="gtListaEntregas" rows="8" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:16px;font-size:12.5px;">${esc(LISTA_ENTREGAS_PADRAO_FINALIZACAO)}</textarea>
    <div class="form-actions">
      <button class="btn" onclick="confirmarGeradorTermoFinalizacao()">Gerar e preencher aprovação</button>
      <button class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
    </div>
  `);
}

function confirmarGeradorTermoFinalizacao(){
  const numero = document.getElementById('gtNumeroContrato').value.trim();
  const data = document.getElementById('gtDataContrato').value;
  const nome = document.getElementById('gtClienteNome').value.trim();
  const cpf = document.getElementById('gtClienteCpf').value.trim();
  const linkDrive = document.getElementById('gtLinkDrive').value.trim();
  const itensEntrega = document.getElementById('gtListaEntregas').value.split('\n').map(i=>i.trim()).filter(Boolean);

  const texto = `Conforme contrato nº ${numero || '____'}, datado em ${dataContratoExtenso(data)} e demais solicitações aprovadas, as partes ${nome}${cpf?`, portador(a) do CPF ${cpf}`:''}, denominado(s) CONTRATANTE, e SAMI Arquitetura e Interiores, denominado simplesmente CONTRATADO, concordam que o projeto foi concluído com a execução e entrega de todas as fases e tarefas definidas no contrato.

O CONTRATANTE informa que, dando-se a finalização do projeto, recebeu todo o material, sendo ele:
${itensEntrega.map(i=>`- ${i}`).join('\n')}

${linkDrive ? `O contratante registra que todo o material acima lhe foi enviado e devidamente recebido pelo link do Google Drive disponibilizado: ${linkDrive}` : 'O contratante registra que todo o material acima lhe foi enviado e devidamente recebido.'}

As partes declaram ainda estar cientes de que, tendo a entrega sido devidamente realizada, estão encerradas as atividades de projeto referentes a esse espaço, portanto não serão realizadas nenhum tipo de modificação dentro desse pacote de projeto. Caso sejam necessárias quaisquer alterações, será realizado novo contrato.

O contratante declara também estar ciente de que, não sendo a CONTRATADA contratada para gerenciar ou acompanhar diretamente a obra, a CONTRATADA fará, conforme contrato, 1 visita técnica de até 1 hora durante o período de obra, e que além desse serviço quaisquer atividades solicitadas pelo contratante, sejam elas visitas ou possíveis alterações de projeto, serão objeto de um contrato à parte. A visita tem prazo máximo de 3 meses, a contar da data de hoje, para acontecer, e deverá ser agendada com no mínimo 48h de antecedência da data pretendida. As mesmas poderão ser realizadas no período que compreende das 9:00h às 11:30h e das 13:30h às 17:00h, de segunda a sexta-feira, exceto feriados.

A visita para ambientação e fotografia dos ambientes será agendada após a conclusão da obra, em comum acordo entre as partes, considerando a disponibilidade dos clientes e da equipe SAMI Arquitetura e Interiores, sempre dentro do horário comercial.

Ao aprovar este termo pelo link, as partes dão por encerradas as fases do projeto.

RESPONSÁVEIS TÉCNICAS
Arquiteta Sabrina Coelho Alves de Andrade — CAU: A289541-2
Arquiteta Mirella Sacha Matilde — CAU: A277813-0`;

  fecharModalEditar();
  preencherFormularioAprovacaoComTexto('termo_finalizacao', 'Termo de Aceite e Finalização de Projeto', texto);
}

function preencherFormularioAprovacaoComTexto(tipo, titulo, descricao){
  toggleForm('formNovaAprovacao', true);
  document.getElementById('apTipo').value = tipo;
  document.getElementById('apTitulo').value = titulo;
  document.getElementById('apDescricao').value = descricao;
  document.getElementById('formNovaAprovacao').scrollIntoView({ behavior:'smooth', block:'start' });
}

/* ================= BACKUP / EXPORTAÇÃO ================= */
const TABELAS_BACKUP = [
  'ambientes','anexos','aprovacao_checklist_itens','aprovacao_imagens',
  'aprovacoes_cliente','atas_reuniao','briefing_respostas','checklist_modelo_itens',
  'checklist_revisao','checklist_revisao_itens','checklist_revisao_obs','clientes',
  'comissoes_rt','compromissos','config_financeiro','config_propostas',
  'config_sistema','conteudo_ideias','conteudo_posts','conteudo_roteiros',
  'contratos','despesas','despesas_fixas','equipe',
  'etapas','financeiro_parcelas','fornecedores','links_rapidos',
  'mural_recados','orcamentos','projeto_entregas','projeto_especificacoes',
  'projetos','proposta_bonus','proposta_calculo','proposta_calculo_pdfs',
  'proposta_entregaveis','proposta_etapa_imagens','proposta_etapa_produtos','proposta_etapas',
  'proposta_galeria','proposta_modelo_bonus','proposta_modelo_etapa_produtos','proposta_modelo_etapas',
  'proposta_pacotes','propostas','redes_sociais_config','registros_visita',
  'relatorios_obra','socios','tarefa_comentarios','tarefa_itens',
  'tarefas','tarefas_recorrentes','tarefas_responsaveis','tarefas_tempo',
];

function paraCSV(linhas){
  if(!linhas || linhas.length===0) return '';
  const colunas = [...new Set(linhas.flatMap(l => Object.keys(l)))];
  const escapar = v => {
    if(v===null || v===undefined) return '';
    const texto = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return `"${texto.replace(/"/g,'""')}"`;
  };
  return [colunas.join(','), ...linhas.map(l => colunas.map(c => escapar(l[c])).join(','))].join('\n');
}

async function exportarBackup(){
  if(!confirm('Baixar um backup de todos os dados do sistema? Vai gerar um arquivo por área (formato CSV, abre no Excel).')) return;

  const btn = document.querySelector('[onclick="exportarBackup()"]');
  if(btn) btn.textContent = 'Gerando...';

  const partes = [];
  for(const tabela of TABELAS_BACKUP){
    try {
      const { data, error } = await sb.from(tabela).select('*');
      if(error) { console.warn('Pulei', tabela, error.message); continue; }
      if(data && data.length > 0){
        partes.push(`\n\n========== ${tabela.toUpperCase()} (${data.length} registros) ==========\n${paraCSV(data)}`);
      }
    } catch(e){ console.warn('Erro em', tabela, e); }
  }

  if(partes.length===0){
    alert('Não consegui ler nenhum dado pro backup.');
    if(btn) btn.textContent = 'Baixar backup';
    return;
  }

  const cabecalho = `BACKUP SAMI GESTAO — gerado em ${new Date().toLocaleString('pt-BR')}\n` +
    `Cada bloco abaixo é uma area do sistema, em formato CSV (abre no Excel).`;
  const conteudo = cabecalho + partes.join('');

  const blob = new Blob([conteudo], { type:'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `backup-sami-${dataLocalISO()}.csv`;
  link.click();
  URL.revokeObjectURL(url);

  if(btn) btn.textContent = 'Baixar backup';
}

/* ================= ROTEIROS DE VÍDEO (Conteúdo) ================= */
function trocarAbaConteudo(tab){
  marcarSubmenuAtivo('conteudo', tab);
  document.querySelectorAll('.ct-tabcontent').forEach(el => el.classList.toggle('hidden', el.id !== 'cttab-'+tab));
  if(tab==='planner') loadConteudo();
  if(tab==='roteiros') loadRoteiros();
  if(tab==='referencias') loadIdeias();
}

const FORMATO_ROTEIRO_LABEL = { reels:'Reels', carrossel:'Carrossel', stories:'Stories', youtube:'YouTube', outro:'Outro' };
const STATUS_ROTEIRO_LABEL = { ideia:'Ideia', roteiro:'Roteiro pronto', gravar:'Gravar', editar:'Editar', pronto:'Pronto' };
const STATUS_ROTEIRO_COR = { ideia:'var(--graphite)', roteiro:'var(--clay)', gravar:'var(--terracotta)', editar:'#7A5C8E', pronto:'var(--sage)' };
let filtroRoteiroAtual = 'todos';

async function loadRoteiros(){
  const [{ data: roteiros }, { data: redes }] = await Promise.all([
    sb.from('conteudo_roteiros').select('*, redes_sociais_config(nome,cor), projetos(nome)').order('criado_em',{ascending:false}),
    sb.from('redes_sociais_config').select('id,nome').order('nome'),
  ]);
  window._roteiros = roteiros || [];

  document.getElementById('rtRede').innerHTML = '<option value="">Sem rede definida</option>' +
    (redes||[]).map(r => `<option value="${r.id}">${esc(r.nome)}</option>`).join('');
  document.getElementById('rtProjeto').dataset.opcional = 'true';
  await preencherSelectProjetos('rtProjeto');

  renderRoteiros();
}

function filtrarRoteiros(status){
  filtroRoteiroAtual = status;
  document.querySelectorAll('#filtroStatusRoteiro .chip').forEach(c => c.classList.toggle('on', c.dataset.fr===status));
  renderRoteiros();
}

function renderRoteiros(){
  const lista = (window._roteiros||[]).filter(r => filtroRoteiroAtual==='todos' || r.status===filtroRoteiroAtual);
  const cont = document.getElementById('listaRoteiros');

  if(lista.length===0){
    cont.innerHTML = '<p class="muted">Nenhuma ideia de vídeo por aqui ainda. Anota as que vierem — depois é só transformar em roteiro.</p>';
    return;
  }

  cont.innerHTML = `<div class="checklist-grid">` + lista.map(r => `
    <details class="checklist-ambiente">
      <summary class="checklist-ambiente-titulo">
        <span>${esc(r.titulo)}</span>
        <span class="checklist-ambiente-count" style="color:${STATUS_ROTEIRO_COR[r.status]};border-color:${STATUS_ROTEIRO_COR[r.status]};">${STATUS_ROTEIRO_LABEL[r.status]}</span>
      </summary>
      <div class="checklist-ambiente-corpo">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
          <span class="badge line">${FORMATO_ROTEIRO_LABEL[r.formato]||r.formato}</span>
          ${r.redes_sociais_config?.nome ? `<span class="badge line" style="color:${r.redes_sociais_config.cor};">${esc(r.redes_sociais_config.nome)}</span>` : ''}
          ${r.projetos?.nome ? `<span class="badge clay">${esc(r.projetos.nome)}</span>` : ''}
          ${r.data_prevista ? `<span class="badge line">${fmtDataBR(r.data_prevista)}</span>` : ''}
        </div>

        ${r.gancho ? `<p class="rev-subgrupo-titulo" style="margin-top:0;">Gancho</p><p style="font-size:13px;margin:0 0 10px;white-space:pre-wrap;">${esc(r.gancho)}</p>` : ''}
        ${r.roteiro ? `<p class="rev-subgrupo-titulo">Roteiro</p><p style="font-size:13px;margin:0 0 10px;white-space:pre-wrap;">${esc(r.roteiro)}</p>` : ''}
        ${r.legenda ? `<p class="rev-subgrupo-titulo">Legenda</p><p style="font-size:13px;margin:0 0 6px;white-space:pre-wrap;">${esc(r.legenda)}</p>
          <button class="btn-ghost" style="font-size:11.5px;padding:0;margin-bottom:10px;" onclick="copiarTexto(${JSON.stringify(r.legenda + (r.hashtags?'\n\n'+r.hashtags:'')).replace(/"/g,'&quot;')})">copiar legenda + hashtags</button>` : ''}
        ${r.hashtags ? `<p style="font-size:12.5px;color:var(--terracotta);margin:0 0 10px;">${esc(r.hashtags)}</p>` : ''}
        ${r.trilha ? `<p style="font-size:12.5px;color:var(--graphite);margin:0 0 6px;">Trilha: ${esc(r.trilha)}</p>` : ''}
        ${r.referencia_url ? `<p style="margin:0 0 10px;"><a href="${esc(r.referencia_url)}" target="_blank" rel="noopener" style="font-size:12.5px;color:var(--terracotta);">ver referência</a></p>` : ''}

        ${r.status === 'pronto' ? `<button type="button" class="btn" style="margin-bottom:10px;" onclick="criarPostDeRoteiro('${r.id}')">Criar post no Planner</button>` : ''}
        <div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding-top:10px;margin-top:6px;">
          <select onchange="atualizarStatusRoteiro('${r.id}', this.value)" style="font-size:12px;border:1px solid var(--line);border-radius:8px;padding:5px 8px;">
            ${Object.entries(STATUS_ROTEIRO_LABEL).map(([v,l]) => `<option value="${v}" ${v===r.status?'selected':''}>${l}</option>`).join('')}
          </select>
          <div style="display:flex;gap:10px;">
            <button class="edit-link" onclick="abrirEdicaoRoteiro('${r.id}')">editar</button>
            <button class="remove-link" onclick="excluirRoteiro('${r.id}')">remover</button>
          </div>
        </div>
      </div>
    </details>`).join('') + `</div>`;
}

function copiarTexto(texto){
  navigator.clipboard.writeText(texto).then(() => alert('Copiado!'));
}

function lerCamposRoteiro(){
  return {
    titulo: document.getElementById('rtTitulo').value.trim(),
    formato: document.getElementById('rtFormato').value,
    rede_id: document.getElementById('rtRede').value || null,
    projeto_id: document.getElementById('rtProjeto').value || null,
    data_prevista: document.getElementById('rtDataPrevista').value || null,
    gancho: document.getElementById('rtGancho').value.trim() || null,
    roteiro: document.getElementById('rtRoteiro').value.trim() || null,
    legenda: document.getElementById('rtLegenda').value.trim() || null,
    hashtags: document.getElementById('rtHashtags').value.trim() || null,
    trilha: document.getElementById('rtTrilha').value.trim() || null,
    referencia_url: document.getElementById('rtReferencia').value.trim() || null,
  };
}

async function criarRoteiro(e){
  e.preventDefault();
  const dados = lerCamposRoteiro();
  if(!dados.titulo) return;

  if(window._roteiroEditandoId){
    const resultado = await sb.from('conteudo_roteiros').update(dados).eq('id', window._roteiroEditandoId);
    if(checarErro(resultado, 'salvar roteiro')) return;
    window._roteiroEditandoId = null;
  } else {
    const resultado = await sb.from('conteudo_roteiros').insert(dados);
    if(checarErro(resultado, 'salvar roteiro')) return;
  }
  e.target.reset();
  toggleForm('formNovoRoteiro', false);
  loadRoteiros();
}

function abrirEdicaoRoteiro(id){
  const r = (window._roteiros||[]).find(x => x.id===id);
  if(!r) return;
  window._roteiroEditandoId = id;
  document.getElementById('rtTitulo').value = r.titulo || '';
  document.getElementById('rtFormato').value = r.formato || 'reels';
  document.getElementById('rtRede').value = r.rede_id || '';
  document.getElementById('rtProjeto').value = r.projeto_id || '';
  document.getElementById('rtDataPrevista').value = r.data_prevista || '';
  document.getElementById('rtGancho').value = r.gancho || '';
  document.getElementById('rtRoteiro').value = r.roteiro || '';
  document.getElementById('rtLegenda').value = r.legenda || '';
  document.getElementById('rtHashtags').value = r.hashtags || '';
  document.getElementById('rtTrilha').value = r.trilha || '';
  document.getElementById('rtReferencia').value = r.referencia_url || '';
  toggleForm('formNovoRoteiro', true);
  document.getElementById('formNovoRoteiro').scrollIntoView({ behavior:'smooth', block:'center' });
}

async function atualizarStatusRoteiro(id, status){
  const r = await sb.from('conteudo_roteiros').update({ status }).eq('id', id);
  if(checarErro(r, 'atualizar status do roteiro')) return;
  loadRoteiros();
}

async function excluirRoteiro(id){
  await excluirComConfirmacao('conteudo_roteiros', id, 'essa ideia de vídeo', () => loadRoteiros());
}

/* ================= ARQUIVAR TAREFA ================= */
async function arquivarTarefa(id){
  if(!confirm('Arquivar essa tarefa? Ela some do kanban mas continua guardada — o tempo cronometrado e o histórico não se perdem.')) return;
  const r = await sb.from('tarefas').update({ arquivada: true }).eq('id', id);
  if(checarErro(r, 'arquivar tarefa')) return;
  window._cartaoAlterado = false;
  fecharModalEditar();
  loadTarefas();
  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
}

async function abrirTarefasArquivadas(){
  const { data: arquivadas } = await sb
    .from('tarefas')
    .select('id,titulo,status,prazo,projetos(nome),ambientes(nome)')
    .eq('arquivada', true)
    .order('criado_em', { ascending: false });

  abrirModal(`
    <p class="label" style="margin-bottom:6px;">Tarefas arquivadas</p>
    <p class="muted" style="margin-top:0;margin-bottom:14px;">Elas não aparecem no kanban, mas continuam salvas. Dá pra trazer de volta a qualquer momento.</p>
    <div style="max-height:360px;overflow-y:auto;">
      ${(arquivadas||[]).length===0
        ? '<p class="muted">Nenhuma tarefa arquivada.</p>'
        : arquivadas.map(t => `
          <div class="quicklink-item">
            <div>
              <p style="margin:0;font-size:13.5px;">${esc(t.titulo)}</p>
              <p style="margin:2px 0 0;font-size:12px;color:var(--graphite);">${esc(t.projetos?.nome||'')}${t.ambientes?.nome?` · ${esc(t.ambientes.nome)}`:''}</p>
            </div>
            <button class="edit-link" onclick="desarquivarTarefa('${t.id}')">restaurar</button>
          </div>`).join('')}
    </div>
    <div class="form-actions" style="margin-top:16px;">
      <button class="btn-ghost" onclick="fecharModalEditar()">Fechar</button>
    </div>
  `);
}

async function desarquivarTarefa(id){
  const r = await sb.from('tarefas').update({ arquivada: false }).eq('id', id);
  if(checarErro(r, 'restaurar tarefa')) return;
  abrirTarefasArquivadas();
  loadTarefas();
}

/* ================= ROTINAS RECORRENTES ================= */
const FREQUENCIA_LABEL = { diaria:'Todo dia', semanal:'Toda semana', quinzenal:'A cada 15 dias', mensal:'Todo mês' };

async function abrirRotinas(){
  const [{ data: rotinas }, { data: projetos }] = await Promise.all([
    sb.from('tarefas_recorrentes').select('*, projetos(nome)').order('criado_em',{ascending:false}),
    sb.from('projetos').select('id,nome').eq('is_modelo', false).order('nome'),
  ]);

  abrirModal(`
    <p class="label" style="margin-bottom:6px;">Rotinas que se repetem</p>
    <p class="muted" style="margin-top:0;margin-bottom:14px;">Tarefas que o sistema recria sozinho na frequência escolhida — ex: toda segunda "revisar prazos da semana".</p>

    <form onsubmit="criarRotina(event)" style="background:var(--paper);border-radius:10px;padding:12px;margin-bottom:16px;">
      <input id="roTitulo" required placeholder="O que se repete (ex: Revisar prazos da semana)" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:8px;" />
      <select id="roProjeto" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:8px;">
        <option value="">Tarefa do escritório (sem projeto)</option>
        ${(projetos||[]).map(p => `<option value="${p.id}">${esc(p.nome)}</option>`).join('')}
      </select>
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <select id="roFrequencia" onchange="ajustarCamposRotina()" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;">
          ${Object.entries(FREQUENCIA_LABEL).map(([v,l]) => `<option value="${v}">${l}</option>`).join('')}
        </select>
        <select id="roDiaSemana" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;">
          ${DIAS_SEMANA.map((d,i) => `<option value="${i}" ${i===1?'selected':''}>${d}</option>`).join('')}
        </select>
        <input id="roDiaMes" type="number" min="1" max="28" value="1" placeholder="dia" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;display:none;" />
      </div>
      <button class="btn" style="width:100%;">+ Criar rotina</button>
    </form>

    <div style="max-height:260px;overflow-y:auto;">
      ${(rotinas||[]).length===0
        ? '<p class="muted">Nenhuma rotina cadastrada ainda.</p>'
        : rotinas.map(r => `
          <div class="quicklink-item">
            <div>
              <p style="margin:0;font-size:13.5px;${r.ativa?'':'opacity:.5;text-decoration:line-through;'}">${esc(r.titulo)}</p>
              <p style="margin:2px 0 0;font-size:12px;color:var(--graphite);">
                ${FREQUENCIA_LABEL[r.frequencia]}${r.frequencia==='semanal'||r.frequencia==='quinzenal' ? ` · ${DIAS_SEMANA[r.dia_semana||1]}` : ''}${r.frequencia==='mensal' ? ` · dia ${r.dia_mes||1}` : ''}${r.projetos?.nome ? ` · ${esc(r.projetos.nome)}` : ' · Escritório'}
              </p>
            </div>
            <span style="display:flex;gap:10px;">
              <button class="edit-link" onclick="alternarRotina('${r.id}', ${r.ativa})">${r.ativa?'pausar':'ativar'}</button>
              <button class="remove-link" onclick="excluirRotina('${r.id}')">remover</button>
            </span>
          </div>`).join('')}
    </div>
    <div class="form-actions" style="margin-top:16px;">
      <button class="btn-ghost" onclick="fecharModalEditar()">Fechar</button>
    </div>
  `);
  ajustarCamposRotina();
}

function ajustarCamposRotina(){
  const freq = document.getElementById('roFrequencia')?.value;
  if(!freq) return;
  document.getElementById('roDiaSemana').style.display = (freq==='semanal'||freq==='quinzenal') ? '' : 'none';
  document.getElementById('roDiaMes').style.display = freq==='mensal' ? '' : 'none';
}

async function criarRotina(e){
  e.preventDefault();
  const titulo = document.getElementById('roTitulo').value.trim();
  if(!titulo) return;
  const freq = document.getElementById('roFrequencia').value;
  const r = await sb.from('tarefas_recorrentes').insert({
    titulo,
    projeto_id: document.getElementById('roProjeto').value || null,
    frequencia: freq,
    dia_semana: (freq==='semanal'||freq==='quinzenal') ? Number(document.getElementById('roDiaSemana').value) : null,
    dia_mes: freq==='mensal' ? Number(document.getElementById('roDiaMes').value) : null,
  });
  if(checarErro(r, 'criar rotina')) return;
  abrirRotinas();
}

async function alternarRotina(id, ativa){
  const r = await sb.from('tarefas_recorrentes').update({ ativa: !ativa }).eq('id', id);
  if(checarErro(r, 'atualizar rotina')) return;
  abrirRotinas();
}

async function excluirRotina(id){
  if(!confirm('Remover essa rotina? As tarefas que ela já criou continuam lá.')) return;
  await sb.from('tarefas_recorrentes').delete().eq('id', id);
  abrirRotinas();
}

/* Verifica as rotinas e cria as tarefas que estão na hora — roda ao abrir o sistema */
async function gerarTarefasRecorrentes(){
  const { data: rotinas } = await sb.from('tarefas_recorrentes').select('*').eq('ativa', true);
  if(!rotinas || rotinas.length===0) return;

  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const hojeStr = dataLocalISO(hoje);
  const novas = [];
  const idsGerados = [];

  for(const r of rotinas){
    if(r.ultima_geracao === hojeStr) continue;
    const ultima = r.ultima_geracao ? new Date(r.ultima_geracao+'T00:00:00') : null;
    const diasDesdeUltima = ultima ? Math.round((hoje - ultima)/(1000*60*60*24)) : 999;

    let deveCriar = false;
    if(r.frequencia === 'diaria') deveCriar = diasDesdeUltima >= 1;
    else if(r.frequencia === 'semanal') deveCriar = hoje.getDay() === (r.dia_semana ?? 1) && diasDesdeUltima >= 7;
    else if(r.frequencia === 'quinzenal') deveCriar = hoje.getDay() === (r.dia_semana ?? 1) && diasDesdeUltima >= 14;
    else if(r.frequencia === 'mensal') deveCriar = hoje.getDate() === (r.dia_mes ?? 1) && diasDesdeUltima >= 28;

    if(deveCriar){
      novas.push({ projeto_id: r.projeto_id || null, titulo: r.titulo, prazo: hojeStr });
      idsGerados.push(r.id);
    }
  }

  if(novas.length > 0) await sb.from('tarefas').insert(novas);
  if(idsGerados.length > 0) await sb.from('tarefas_recorrentes').update({ ultima_geracao: hojeStr }).in('id', idsGerados);
}

/* ================= REUNIÃO AO VIVO (ata que salva sozinha) ================= */
let _ataAoVivoId = null;
let _timerSalvarAta = null;

async function iniciarReuniaoAoVivo(){
  const resultado = await sb.from('atas_reuniao').insert({
    projeto_id: projetoAtualId,
    data: dataLocalISO(),
  }).select('id').single();
  if(checarErro(resultado, 'iniciar ata')) return;

  _ataAoVivoId = resultado.data.id;
  document.getElementById('avParticipantes').value = '';
  document.getElementById('avDecisoes').value = '';
  document.getElementById('avPendencias').value = '';
  document.getElementById('avResponsaveis').value = '';
  document.getElementById('avVisivelCliente').checked = false;
  document.getElementById('statusSalvoAta').textContent = '';
  document.getElementById('reuniaoAoVivo').classList.remove('hidden');
  toggleForm('formNovaAta', false);
  document.getElementById('avDecisoes').focus();
}

/* Salva sozinho enquanto digita, com uma folga de 1,5s pra não gravar a cada tecla */
function salvarReuniaoAoVivo(){
  if(!_ataAoVivoId) return;
  document.getElementById('statusSalvoAta').textContent = 'salvando...';
  clearTimeout(_timerSalvarAta);
  _timerSalvarAta = setTimeout(async () => {
    const r = await sb.from('atas_reuniao').update({
      participantes: document.getElementById('avParticipantes').value.trim() || null,
      decisoes: document.getElementById('avDecisoes').value.trim() || null,
      pendencias: document.getElementById('avPendencias').value.trim() || null,
      responsaveis: document.getElementById('avResponsaveis').value.trim() || null,
      visivel_cliente: document.getElementById('avVisivelCliente').checked,
    }).eq('id', _ataAoVivoId);
    const status = document.getElementById('statusSalvoAta');
    if(r.error){ status.textContent = 'erro ao salvar'; status.style.color = 'var(--alert)'; return; }
    status.textContent = `salvo às ${new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}`;
    status.style.color = 'var(--sage)';
  }, 1500);
}

async function encerrarReuniaoAoVivo(){
  clearTimeout(_timerSalvarAta);
  if(_ataAoVivoId){
    await sb.from('atas_reuniao').update({
      participantes: document.getElementById('avParticipantes').value.trim() || null,
      decisoes: document.getElementById('avDecisoes').value.trim() || null,
      pendencias: document.getElementById('avPendencias').value.trim() || null,
      responsaveis: document.getElementById('avResponsaveis').value.trim() || null,
      visivel_cliente: document.getElementById('avVisivelCliente').checked,
    }).eq('id', _ataAoVivoId);
  }
  _ataAoVivoId = null;
  document.getElementById('reuniaoAoVivo').classList.add('hidden');
  loadAtas();
}

async function alternarAtaVisivelCliente(id, visivelAtual){
  const r = await sb.from('atas_reuniao').update({ visivel_cliente: !visivelAtual }).eq('id', id);
  if(checarErro(r, 'atualizar visibilidade da ata')) return;
  loadAtas();
}

/* ================= PRODUTIVIDADE DO PROJETO ================= */
/* ---- Orçado x realizado por etapa ----
   Horas orçadas vêm do cálculo interno da proposta ligada ao projeto;
   horas trabalhadas vêm do cronômetro, resumidas como SAMI.
   Sem cálculo, vale o comparativo manual de horas estimadas nas etapas. */
function normalizarNomeEtapa(nome){
  return String(nome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function etapaCalculoDaEtapaProjeto(nomeEtapa){
  const n = normalizarNomeEtapa(nomeEtapa);
  if(n.includes('briefing') || n.includes('levantamento')) return 'briefing';
  if(n.includes('estudo')) return 'estudo';
  if(n.includes('anteprojeto')) return 'anteprojeto';
  if(n.includes('executivo')) return 'executivo';
  return null;
}
function segundosPorEtapaCalculo(etapas, tarefas, registros){
  const mapaEtapa = new Map((etapas || []).map(e => [e.id, e.nome]));
  const mapaTarefa = new Map((tarefas || []).map(t => [t.id, t]));
  const seg = { briefing:0, estudo:0, anteprojeto:0, executivo:0 };
  (registros || []).forEach(r => {
    let nomeEtapa = null;
    if(r.etapa_id && mapaEtapa.has(r.etapa_id)) nomeEtapa = mapaEtapa.get(r.etapa_id);
    else if(r.tarefa_id && mapaTarefa.get(r.tarefa_id)?.etapa_id) nomeEtapa = mapaEtapa.get(mapaTarefa.get(r.tarefa_id).etapa_id);
    const chave = etapaCalculoDaEtapaProjeto(nomeEtapa);
    if(chave) seg[chave] += r.duracao_segundos || 0;
  });
  return seg;
}
function fmtHorasDecimal(h){
  return (Math.round(h * 10) / 10).toFixed(1).replace('.', ',').replace(',0', '') + 'h';
}
async function definirPacoteFechado(chave){
  const propostaId = window._orcadoPropostaId;
  if(!propostaId) return;
  const resultado = await sb.from('proposta_calculo').update({ pacote_fechado: chave }).eq('proposta_id', propostaId);
  if(resultado && resultado.error){
    alert('Não consegui guardar o pacote fechado: ' + resultado.error.message + '\nConfira se o SQL orcado-realizado.sql já foi rodado no Supabase.');
    return;
  }
  loadProdutividadeProjeto();
}
async function ligarPropostaAoProjeto(){
  const sel = document.getElementById('orcadoPropostaSelect');
  if(!sel || !sel.value) return;
  const resultado = await sb.from('propostas').update({ projeto_id: projetoAtualId }).eq('id', sel.value);
  if(checarErro(resultado, 'ligar proposta ao projeto')) return;
  loadProdutividadeProjeto();
}
async function blocoOrcadoRealizado(etapas, tarefas, registros){
  const { data: proposta } = await sb.from('propostas')
    .select('id,titulo').eq('projeto_id', projetoAtualId)
    .order('criado_em', { ascending:false }).limit(1).maybeSingle();

  if(!proposta){
    const [{ data: calculos }, { data: propostas }] = await Promise.all([
      sb.from('proposta_calculo').select('proposta_id'),
      sb.from('propostas').select('id,titulo,lead_nome,clientes(nome_completo)').is('projeto_id', null).order('criado_em', { ascending:false }).limit(50),
    ]);
    const comCalculo = new Set((calculos || []).map(c => c.proposta_id));
    const opcoes = (propostas || []).filter(p => comCalculo.has(p.id));
    if(opcoes.length === 0) return { html:'', temCalculo:false };
    return { temCalculo:false, html: `
      <div class="card" style="margin-bottom:24px;">
        <p class="label" style="margin:0 0 4px;">Horas orçadas × trabalhadas</p>
        <p class="muted" style="margin:0 0 12px;">Este projeto ainda não está ligado a uma proposta. Ligue uma vez para trazer as horas do cálculo interno, sem redigitar nas etapas.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <select id="orcadoPropostaSelect" style="flex:1;min-width:220px;border:1px solid var(--line);border-radius:9px;padding:9px 10px;">
            ${opcoes.map(p => `<option value="${p.id}">${esc(p.titulo)}${(p.clientes?.nome_completo || p.lead_nome) ? ' — ' + esc(p.clientes?.nome_completo || p.lead_nome) : ''}</option>`).join('')}
          </select>
          <button type="button" class="btn" onclick="ligarPropostaAoProjeto()">Ligar proposta</button>
        </div>
      </div>` };
  }

  const { data: calc } = await sb.from('proposta_calculo').select('*').eq('proposta_id', proposta.id).maybeSingle();
  if(!calc){
    return { temCalculo:false, html: `
      <div class="card" style="margin-bottom:24px;">
        <p class="label" style="margin:0 0 4px;">Horas orçadas × trabalhadas</p>
        <p class="muted" style="margin:0 0 12px;">A proposta ligada a este projeto ainda não tem cálculo interno preenchido. Preencha as horas por etapa lá e o comparativo aparece aqui sozinho.</p>
        <button type="button" class="btn" onclick="navigate('proposta-detalhe',{propostaId:'${proposta.id}'})">Abrir proposta</button>
      </div>` };
  }

  window._orcadoPropostaId = proposta.id;
  const pacote = PACOTES_CALCULO.find(pk => pk.chave === calc.pacote_fechado) || PACOTES_CALCULO[1];
  const seg = segundosPorEtapaCalculo(etapas, tarefas, registros);
  const linhas = ETAPAS_CALCULO.map(et => {
    const orcado = numeroCalculo(calc.horas?.[et.chave]?.[pacote.chave]);
    const trabalhado = (seg[et.chave] || 0) / 3600;
    const pct = orcado > 0 ? Math.round((trabalhado / orcado) * 100) : null;
    return { ...et, orcado, trabalhado, pct };
  }).filter(l => l.orcado > 0 || l.trabalhado > 0);
  const totalOrcado = linhas.reduce((s, l) => s + l.orcado, 0);
  const totalTrabalhado = linhas.reduce((s, l) => s + l.trabalhado, 0);
  const pctTotal = totalOrcado > 0 ? Math.round((totalTrabalhado / totalOrcado) * 100) : 0;
  const corTotal = pctTotal > 100 ? 'var(--alert)' : pctTotal >= 80 ? 'var(--terracotta)' : 'var(--sage)';

  const situacao = l => {
    if(l.pct === null) return '<span style="color:var(--graphite);">Sem horas orçadas</span>';
    if(l.pct > 100) return `<span style="color:var(--alert);font-weight:700;">Passou ${fmtHorasDecimal(l.trabalhado - l.orcado)} do orçado</span>`;
    if(l.pct >= 80) return '<span style="color:var(--terracottaDark);font-weight:700;">Perto do limite</span>';
    if(l.trabalhado > 0) return '<span style="color:var(--sage);font-weight:700;">Dentro do previsto</span>';
    return '<span style="color:var(--graphite);">Ainda não começou</span>';
  };

  return { temCalculo:true, html: `
    <div class="card" style="margin-bottom:24px;border-left:3px solid ${corTotal};">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:14px;margin-bottom:14px;">
        <div>
          <p class="label" style="margin:0 0 4px;">Horas orçadas × trabalhadas</p>
          <p class="muted" style="margin:0;font-size:12.5px;">Horas do cálculo interno da proposta · trabalhado pelo cronômetro, resumido como SAMI.</p>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <span style="font-size:12.5px;font-weight:700;">Pacote fechado:</span>
          ${PACOTES_CALCULO.map(pk => `<button type="button" onclick="definirPacoteFechado('${pk.chave}')" style="border:1px solid ${pk.chave === pacote.chave ? 'var(--ink)' : 'var(--line)'};background:${pk.chave === pacote.chave ? 'var(--ink)' : '#fff'};color:${pk.chave === pacote.chave ? '#fff' : 'var(--ink)'};border-radius:999px;padding:7px 12px;font-size:12.5px;font-weight:${pk.chave === pacote.chave ? '700' : '400'};cursor:pointer;">${pk.nome}</button>`).join('')}
        </div>
      </div>
      <div style="display:flex;gap:26px;flex-wrap:wrap;margin-bottom:12px;">
        <div><p class="label" style="margin:0;">Orçadas</p><p style="font-size:22px;font-weight:700;margin:2px 0 0;">${fmtHorasDecimal(totalOrcado)}</p></div>
        <div><p class="label" style="margin:0;">Trabalhadas</p><p style="font-size:22px;font-weight:700;margin:2px 0 0;">${fmtHorasDecimal(totalTrabalhado)}</p></div>
        <div><p class="label" style="margin:0;">Consumo</p><p style="font-size:22px;font-weight:700;color:${corTotal};margin:2px 0 0;">${pctTotal}%</p></div>
      </div>
      <div class="bar" style="height:8px;margin-bottom:16px;"><div style="width:${Math.min(100, pctTotal)}%;background:${corTotal};"></div></div>
      <table>
        <thead><tr><th>Etapa</th><th style="text-align:right;">Orçado</th><th style="text-align:right;">Trabalhado</th><th style="text-align:right;">Consumo</th><th>Situação</th></tr></thead>
        <tbody>
          ${linhas.map(l => `<tr>
            <td>${esc(l.nome)}</td>
            <td style="text-align:right;font-family:'IBM Plex Mono',monospace;">${fmtHorasDecimal(l.orcado)}</td>
            <td style="text-align:right;font-family:'IBM Plex Mono',monospace;">${fmtHorasDecimal(l.trabalhado)}</td>
            <td style="text-align:right;font-weight:700;${l.pct > 100 ? 'color:var(--alert);' : ''}">${l.pct === null ? '—' : l.pct + '%'}</td>
            <td>${situacao(l)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <p class="muted" style="margin:12px 0 0;font-size:12px;">Etapa acima de 80% das horas orçadas aparece na Central de hoje; acima de 100%, entra como urgente. Ao fechar o projeto, esse comparativo mostra onde ajustar as horas do próximo cálculo.</p>
    </div>` };
}

async function loadProdutividadeProjeto(){
  await ensureChartJs();
  const cont = document.getElementById('produtividadeConteudo');
  cont.innerHTML = '<p class="muted">Carregando...</p>';

  const [{ data: tarefas }, { data: registros }, { data: etapas }, { data: ambientes }] = await Promise.all([
    sb.from('tarefas').select('id,titulo,status,etapa_id,ambiente_id').eq('projeto_id', projetoAtualId),
    sb.from('tarefas_tempo').select('tarefa_id,etapa_id,equipe_id,duracao_segundos,equipe(nome)').not('duracao_segundos','is',null),
    sb.from('etapas').select('id,nome,horas_projetadas').eq('projeto_id', projetoAtualId),
    sb.from('ambientes').select('id,nome').eq('projeto_id', projetoAtualId),
  ]);

  const idsDoProjeto = new Set((tarefas||[]).map(t => t.id));
  const idsEtapas = new Set((etapas||[]).map(e => e.id));
  // Entram os registros feitos na tarefa e também os feitos direto na etapa
  const registrosDoProjeto = (registros||[]).filter(r =>
    (r.tarefa_id && idsDoProjeto.has(r.tarefa_id)) || (r.etapa_id && idsEtapas.has(r.etapa_id))
  );

  if(registrosDoProjeto.length === 0){
    const orcado = await blocoOrcadoRealizado(etapas, tarefas, registrosDoProjeto);
    const projTotal = (etapas||[]).reduce((s,e) => s + Number(e.horas_projetadas||0), 0);
    cont.innerHTML = orcado.html + `<div class="card" style="max-width:560px;">
      <p class="label">Produtividade</p>
      <p class="muted" style="margin-top:0;">Nenhum tempo cronometrado nesse projeto ainda. Use o botão "▶ Iniciar" nas tarefas (aba Tarefas) pra começar a medir.</p>
      ${projTotal > 0 ? `<p style="margin:10px 0 0;font-size:13.5px;">Já existem <b>${projTotal.toFixed(1).replace('.',',')}h</b> estimadas nas etapas desse projeto — assim que começar a cronometrar, o comparativo aparece aqui.</p>` : ''}
    </div>`;
    return;
  }

  const mapaEtapa = new Map((etapas||[]).map(e => [e.id, e.nome]));
  const mapaAmbiente = new Map((ambientes||[]).map(a => [a.id, a.nome]));
  const mapaTarefa = new Map((tarefas||[]).map(t => [t.id, t]));

  // Totais
  const totalSeg = registrosDoProjeto.reduce((s,r) => s + (r.duracao_segundos||0), 0);

  const porTarefa = new Map();
  const porEtapa = new Map();
  const porAmbiente = new Map();

  registrosDoProjeto.forEach(r => {
    const seg = r.duracao_segundos || 0;
    const t = r.tarefa_id ? mapaTarefa.get(r.tarefa_id) : null;

    if(r.etapa_id && !r.tarefa_id){
      // registro feito direto na etapa
      const nomeEtapa = mapaEtapa.get(r.etapa_id) || 'Etapa removida';
      porEtapa.set(nomeEtapa, (porEtapa.get(nomeEtapa)||0) + seg);
      return;
    }

    porTarefa.set(r.tarefa_id, (porTarefa.get(r.tarefa_id)||0) + seg);
    if(t){
      const nomeEtapa = t.etapa_id ? (mapaEtapa.get(t.etapa_id) || 'Etapa removida') : 'Sem etapa';
      porEtapa.set(nomeEtapa, (porEtapa.get(nomeEtapa)||0) + seg);
      const nomeAmb = t.ambiente_id ? (mapaAmbiente.get(t.ambiente_id) || 'Ambiente removido') : 'Sem ambiente';
      porAmbiente.set(nomeAmb, (porAmbiente.get(nomeAmb)||0) + seg);
    }
  });

  const tarefasOrdenadas = [...porTarefa.entries()]
    .map(([id, seg]) => ({ titulo: mapaTarefa.get(id)?.titulo || '(tarefa removida)', seg, status: mapaTarefa.get(id)?.status }))
    .sort((a,b) => b.seg - a.seg);

  const tarefasComTempo = porTarefa.size;
  const mediaSeg = tarefasComTempo > 0 ? Math.round([...porTarefa.values()].reduce((a,b)=>a+b,0) / tarefasComTempo) : 0;
  const totalTarefas = (tarefas||[]).length;

  // 1.2 — de onde vem o tempo total: o que foi cronometrado em tarefas e
  // o que foi cronometrado direto na etapa (sem tarefa). A tabela "Tempo por
  // tarefa" soma só a primeira parte, por isso é menor que o total.
  const segPorTarefa = [...porTarefa.values()].reduce((a,b)=>a+b,0);
  const segDiretoEtapa = registrosDoProjeto.filter(r => r.etapa_id && !r.tarefa_id).reduce((s,r)=>s+(r.duracao_segundos||0),0);

  /* Projetado x trabalhado: soma as horas estimadas das etapas e compara
     com o que o cronômetro registrou. */
  const horasProjetadasTotal = (etapas||[]).reduce((s,e) => s + Number(e.horas_projetadas||0), 0);
  const horasTrabalhadas = totalSeg / 3600;
  const pctConsumo = horasProjetadasTotal > 0 ? Math.round((horasTrabalhadas/horasProjetadasTotal)*100) : null;
  const corConsumo = pctConsumo === null ? 'var(--graphite)'
    : pctConsumo > 100 ? 'var(--alert)'
    : pctConsumo >= 70 ? 'var(--clay)'
    : 'var(--sage)';

  // Projeção pelo ritmo: se X% das tarefas estão prontas e gastamos Y horas,
  // no mesmo ritmo o projeto inteiro consumiria Y / (X/100) horas.
  const concluidas = (tarefas||[]).filter(t => t.status==='concluida').length;
  const pctConcluido = totalTarefas > 0 ? (concluidas/totalTarefas) : 0;
  const projecaoFinal = (pctConcluido > 0.05 && horasTrabalhadas > 0) ? horasTrabalhadas / pctConcluido : null;
  const vaiEstourar = projecaoFinal !== null && horasProjetadasTotal > 0 && projecaoFinal > horasProjetadasTotal;

  const blocoComparativo = horasProjetadasTotal > 0 ? `
    <div class="card" style="margin-bottom:24px;border-left:3px solid ${corConsumo};">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:16px;margin-bottom:14px;">
        <div>
          <p class="label" style="margin:0 0 4px;">Horas projetadas × trabalhadas</p>
          <p class="muted" style="margin:0;font-size:12.5px;">Compara o que você estimou nas etapas com o que o cronômetro registrou.</p>
        </div>
        <div style="display:flex;gap:26px;">
          <div><p class="label" style="margin:0;">Projetadas</p><p style="font-size:20px;font-weight:700;font-family:'Space Grotesk',sans-serif;margin:2px 0 0;">${horasProjetadasTotal.toFixed(1).replace('.',',')}h</p></div>
          <div><p class="label" style="margin:0;">Trabalhadas</p><p style="font-size:20px;font-weight:700;font-family:'Space Grotesk',sans-serif;margin:2px 0 0;">${horasTrabalhadas.toFixed(1).replace('.',',')}h</p></div>
          <div><p class="label" style="margin:0;">Consumo</p><p style="font-size:20px;font-weight:700;font-family:'Space Grotesk',sans-serif;color:${corConsumo};margin:2px 0 0;">${pctConsumo}%</p></div>
        </div>
      </div>
      <div class="bar" style="height:8px;"><div style="width:${Math.min(100,pctConsumo)}%;background:${corConsumo};"></div></div>

      ${vaiEstourar ? `
        <div style="background:rgba(172,116,85,.10);border-radius:9px;padding:12px 14px;margin-top:14px;">
          <p style="margin:0;font-size:13px;font-weight:600;color:var(--terracotta);">Ritmo aponta estouro de horas</p>
          <p style="margin:3px 0 0;font-size:12.5px;color:var(--graphite);">No ritmo atual (${Math.round(pctConcluido*100)}% das tarefas concluídas), o projeto terminaria com cerca de ${projecaoFinal.toFixed(0)}h — acima das ${horasProjetadasTotal.toFixed(1).replace('.',',')}h estimadas.</p>
        </div>` : ''}

      <table style="margin-top:16px;">
        <thead><tr><th>Etapa</th><th style="text-align:right;">Projetado</th><th style="text-align:right;">Trabalhado</th><th style="text-align:right;">Diferença</th><th style="width:70px;text-align:right;">Consumo</th></tr></thead>
        <tbody>
          ${(etapas||[]).filter(e => e.horas_projetadas).map(e => {
            const trab = (porEtapa.get(e.nome)||0)/3600;
            const proj = Number(e.horas_projetadas);
            const pct = Math.round((trab/proj)*100);
            const cor = pct > 100 ? 'var(--alert)' : pct >= 70 ? 'var(--clay)' : 'var(--sage)';
            const dif = trab - proj;
            return `<tr>
              <td>${esc(e.nome)}</td>
              <td style="text-align:right;font-family:'IBM Plex Mono',monospace;">${proj.toFixed(1).replace('.',',')}h</td>
              <td style="text-align:right;font-family:'IBM Plex Mono',monospace;">${trab.toFixed(1).replace('.',',')}h</td>
              <td style="text-align:right;font-family:'IBM Plex Mono',monospace;color:${dif>0?'var(--alert)':'var(--graphite)'};">${dif>0?'+':''}${dif.toFixed(1).replace('.',',')}h</td>
              <td style="text-align:right;"><span class="pill" style="color:${cor};border-color:${cor};">${pct}%</span></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>` : `
    <div class="card" style="margin-bottom:24px;">
      <p class="label" style="margin:0 0 4px;">Horas projetadas × trabalhadas</p>
      <p class="muted" style="margin:0;">Preencha "Horas estimadas" nas etapas (aba Etapas) pra ver aqui se o projeto está dentro do previsto.</p>
    </div>`;

  const orcado = await blocoOrcadoRealizado(etapas, tarefas, registrosDoProjeto);
  cont.innerHTML = orcado.html + (orcado.temCalculo ? '' : blocoComparativo) + `
    <div class="grid cards4" style="margin-bottom:24px;">
      <div class="card"><p class="label">Tempo total</p><p style="font-size:24px;font-weight:700;font-family:'Space Grotesk',sans-serif;color:var(--terracotta);">${fmtHoras(totalSeg)}</p></div>
      <div class="card"><p class="label">Tarefas cronometradas</p><p style="font-size:24px;font-weight:700;font-family:'Space Grotesk',sans-serif;">${tarefasComTempo}<span style="font-size:14px;font-weight:400;color:var(--graphite);"> de ${totalTarefas}</span></p></div>
      <div class="card"><p class="label">Média por tarefa cronometrada</p><p style="font-size:24px;font-weight:700;font-family:'Space Grotesk',sans-serif;">${fmtHoras(mediaSeg)}</p><p class="muted" style="font-size:11.5px;margin:2px 0 0;">só tarefas com tempo registrado</p></div>
      <div class="card"><p class="label">Mais demorada</p>${tarefasOrdenadas.length > 0 ? `<p style="font-size:15px;font-weight:600;margin-top:6px;">${esc(tarefasOrdenadas[0].titulo)}</p><p class="mono" style="font-size:12px;color:var(--terracotta);margin:2px 0 0;">${fmtHoras(tarefasOrdenadas[0].seg)}</p>` : '<p class="muted" style="margin-top:6px;font-size:13px;">Tempo medido por etapa</p>'}</div>
    </div>

    <div class="card" style="margin-bottom:24px;">
      <p class="label" style="margin:0 0 6px;">De onde vem esse tempo</p>
      <p style="margin:0;font-size:13.5px;">Tempo por tarefa: <b>${fmtHoras(segPorTarefa)}</b> · Tempo direto na etapa: <b>${fmtHoras(segDiretoEtapa)}</b> · Total: <b>${fmtHoras(totalSeg)}</b></p>
      <p class="muted" style="margin:6px 0 0;font-size:12px;">Tempo direto na etapa é o que foi cronometrado na etapa, sem estar ligado a uma tarefa. Por isso a tabela "Tempo por tarefa" soma menos que o total.</p>
    </div>

    <div class="chartbox" style="margin-bottom:24px;">
      <p class="label">Horas por etapa — SAMI</p>
      <canvas id="chartProdEtapa" height="200"></canvas>
    </div>

    ${porAmbiente.size > 1 ? `
    <div class="chartbox" style="margin-bottom:24px;">
      <p class="label">Horas por ambiente</p>
      <canvas id="chartProdAmbiente" height="150"></canvas>
    </div>` : ''}

    ${tarefasOrdenadas.length === 0 ? '' : `
    <p class="label" style="margin-bottom:10px;">Tempo por tarefa</p>
    <div class="card" style="padding:0;">
      <table>
        <thead><tr><th>Tarefa</th><th>Status</th><th style="text-align:right;">Tempo</th><th style="width:130px;">Participação</th></tr></thead>
        <tbody>
          ${tarefasOrdenadas.map(t => {
            const pct = Math.round((t.seg/totalSeg)*100);
            return `<tr>
              <td>${esc(t.titulo)}</td>
              <td><span class="pill" style="color:${STATUS_PILL_COR[t.status]||'var(--graphite)'};border-color:${STATUS_PILL_COR[t.status]||'var(--line)'};">${STATUS_TAREFA_LABEL[t.status]||'—'}</span></td>
              <td style="text-align:right;font-family:'IBM Plex Mono',monospace;">${fmtHoras(t.seg)}</td>
              <td>
                <div class="bar" style="height:6px;"><div style="width:${pct}%"></div></div>
                <span style="font-size:11px;color:var(--graphite);">${pct}%</span>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`}`;

  const CORES_GRAF = ['#AC7455','#5C6E5A','#9C6B4F','#3E4A3E','#8B3A2B','#7A5C8E','#4A7A8C','#B08968'];
  const emHoras = m => [...m.values()].map(s => Math.round((s/3600)*10)/10);

  if(charts.prodEtapa) charts.prodEtapa.destroy();
  charts.prodEtapa = new Chart(document.getElementById('chartProdEtapa'), {
    type:'bar',
    data:{ labels:[...porEtapa.keys()], datasets:[{ data: emHoras(porEtapa), backgroundColor:'#AC7455' }]},
    options:{indexAxis:'y', plugins:{legend:{display:false}}, scales:{x:{grid:{color:'#EFEAE1'}},y:{grid:{display:false}}}}
  });

  if(porAmbiente.size > 1){
    if(charts.prodAmbiente) charts.prodAmbiente.destroy();
    charts.prodAmbiente = new Chart(document.getElementById('chartProdAmbiente'), {
      type:'bar',
      data:{ labels:[...porAmbiente.keys()], datasets:[{ data: emHoras(porAmbiente), backgroundColor:'#9C6B4F' }]},
      options:{plugins:{legend:{display:false}}, scales:{x:{grid:{display:false}},y:{grid:{color:'#EFEAE1'}}}}
    });
  }
}

/* ================= PAINEL "HOJE" DO FINANCEIRO ================= */
async function renderPainelHoje(){
  const cont = document.getElementById('painelHojeFinanceiro');
  if(!cont) return;

  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const hojeStr = dataLocalISO(hoje);
  const fimSemana = new Date(hoje); fimSemana.setDate(fimSemana.getDate() + 7);
  const fimSemanaStr = dataLocalISO(fimSemana);

  const [{ data: aReceber }, { data: aPagar }, { data: comissoesPend }] = await Promise.all([
    sb.from('financeiro_parcelas').select('id,descricao,valor,vencimento,projeto_id,projetos(nome,clientes(nome_completo))').neq('status','pago').lte('vencimento', fimSemanaStr).order('vencimento'),
    sb.from('despesas').select('id,descricao,valor,vencimento').neq('status','pago').lte('vencimento', fimSemanaStr).order('vencimento'),
    sb.from('comissoes_rt').select('id,descricao,valor,data_prevista').eq('status','pendente').lte('data_prevista', fimSemanaStr).order('data_prevista'),
  ]);

  const atrasadas = (aReceber||[]).filter(p => p.vencimento < hojeStr);
  const daSemana = (aReceber||[]).filter(p => p.vencimento >= hojeStr);
  const contasAtrasadas = (aPagar||[]).filter(d => d.vencimento < hojeStr);
  const contasSemana = (aPagar||[]).filter(d => d.vencimento >= hojeStr);

  const totalAtrasado = atrasadas.reduce((s,p) => s + Number(p.valor), 0);
  const totalSemana = daSemana.reduce((s,p) => s + Number(p.valor), 0);

  const diasAtraso = venc => Math.round((hoje - new Date(venc+'T00:00:00'))/(1000*60*60*24));

  if(atrasadas.length===0 && daSemana.length===0 && contasAtrasadas.length===0 && contasSemana.length===0 && (comissoesPend||[]).length===0){
    cont.innerHTML = `<div class="card" style="border-left:3px solid var(--sage);">
      <p style="margin:0;font-size:14px;">Nada vencendo nos próximos 7 dias e nenhuma conta atrasada.</p>
    </div>`;
    return;
  }

  cont.innerHTML = `
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;">
      ${atrasadas.length > 0 ? `
        <div class="card" style="border-left:3px solid var(--alert);">
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;">
            <p class="label" style="margin:0;color:var(--alert);">Cobrar — atrasado</p>
            <span class="mono" style="font-size:14px;font-weight:600;color:var(--alert);">${fmtMoeda(totalAtrasado)}</span>
          </div>
          ${atrasadas.slice(0,5).map(p => `
            <div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;font-size:13px;border-bottom:1px solid var(--paper);">
              <span>${esc(p.projetos?.clientes?.nome_completo || p.projetos?.nome || p.descricao || 'Parcela')}
                <span style="color:var(--alert);font-size:11.5px;"> · ${diasAtraso(p.vencimento)}d</span></span>
              <b>${fmtMoeda(p.valor)}</b>
            </div>`).join('')}
          ${atrasadas.length>5?`<p class="muted" style="font-size:11.5px;margin:6px 0 0;">+${atrasadas.length-5} outras</p>`:''}
        </div>` : ''}

      ${daSemana.length > 0 ? `
        <div class="card" style="border-left:3px solid var(--terracotta);">
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;">
            <p class="label" style="margin:0;color:var(--terracotta);">A receber — 7 dias</p>
            <span class="mono" style="font-size:14px;font-weight:600;color:var(--terracotta);">${fmtMoeda(totalSemana)}</span>
          </div>
          ${daSemana.slice(0,5).map(p => `
            <div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;font-size:13px;border-bottom:1px solid var(--paper);">
              <span>${esc(p.projetos?.clientes?.nome_completo || p.projetos?.nome || p.descricao || 'Parcela')}
                <span style="color:var(--graphite);font-size:11.5px;"> · ${fmtDataBR(p.vencimento)}</span></span>
              <b>${fmtMoeda(p.valor)}</b>
            </div>`).join('')}
          ${daSemana.length>5?`<p class="muted" style="font-size:11.5px;margin:6px 0 0;">+${daSemana.length-5} outras</p>`:''}
        </div>` : ''}

      ${(contasAtrasadas.length + contasSemana.length) > 0 ? `
        <div class="card" style="border-left:3px solid var(--clay);">
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;">
            <p class="label" style="margin:0;color:var(--clay);">Contas a pagar</p>
            <span class="mono" style="font-size:14px;font-weight:600;color:var(--clay);">${fmtMoeda([...contasAtrasadas,...contasSemana].reduce((s,d)=>s+Number(d.valor),0))}</span>
          </div>
          ${[...contasAtrasadas,...contasSemana].slice(0,5).map(d => `
            <div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;font-size:13px;border-bottom:1px solid var(--paper);">
              <span>${esc(d.descricao)}
                <span style="color:${d.vencimento<hojeStr?'var(--alert)':'var(--graphite)'};font-size:11.5px;"> · ${d.vencimento<hojeStr?`${diasAtraso(d.vencimento)}d atrasada`:fmtDataBR(d.vencimento)}</span></span>
              <b>${fmtMoeda(d.valor)}</b>
            </div>`).join('')}
          ${(contasAtrasadas.length+contasSemana.length)>5?`<p class="muted" style="font-size:11.5px;margin:6px 0 0;">+${contasAtrasadas.length+contasSemana.length-5} outras</p>`:''}
        </div>` : ''}

      ${(comissoesPend||[]).length > 0 ? `
        <div class="card" style="border-left:3px solid var(--sage);">
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;">
            <p class="label" style="margin:0;color:var(--sage);">Comissões a receber</p>
            <span class="mono" style="font-size:14px;font-weight:600;color:var(--sage);">${fmtMoeda(comissoesPend.reduce((s,c)=>s+Number(c.valor),0))}</span>
          </div>
          ${comissoesPend.slice(0,5).map(c => `
            <div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;font-size:13px;border-bottom:1px solid var(--paper);">
              <span>${esc(c.descricao||'Comissão')}</span>
              <b>${fmtMoeda(c.valor)}</b>
            </div>`).join('')}
          ${comissoesPend.length>5?`<p class="muted" style="font-size:11.5px;margin:6px 0 0;">+${comissoesPend.length-5} outras</p>`:''}
        </div>` : ''}
    </div>`;
}

/* ================= COMISSÕES RT ================= */
function calcularComissaoRT(){
  const compra = parseValorBR(document.getElementById('crValorCompra').value);
  const pct = parseValorBR(document.getElementById('crPercentual').value);
  if(!isNaN(compra) && !isNaN(pct) && compra > 0 && pct > 0){
    const valor = (compra * pct) / 100;
    document.getElementById('crValor').value = valor.toFixed(2).replace('.', ',');
  }
}

async function criarComissaoRT(e){
  e.preventDefault();
  const valor = parseValorBR(document.getElementById('crValor').value);
  if(isNaN(valor)){ alert('Digita o valor da comissão.'); return; }
  const dataReceb = document.getElementById('crDataRecebimento').value;
  const valorCompra = document.getElementById('crValorCompra').value.trim();
  const pct = document.getElementById('crPercentual').value.trim();

  const resultado = await sb.from('comissoes_rt').insert({
    projeto_id: document.getElementById('crProjeto').value || null,
    fornecedor_id: document.getElementById('crFornecedor').value || null,
    descricao: document.getElementById('crDescricao').value.trim() || null,
    valor_compra: valorCompra ? parseValorBR(valorCompra) : null,
    percentual: pct ? parseValorBR(pct) : null,
    valor,
    data_prevista: document.getElementById('crDataPrevista').value || null,
    data_recebimento: dataReceb || null,
    status: dataReceb ? 'recebido' : 'pendente',
    observacao: document.getElementById('crObservacao').value.trim() || null,
  });
  if(checarErro(resultado, 'lançar comissão')) return;
  e.target.reset();
  toggleForm('formComissaoRT', false);
  loadEntradas();
}

async function marcarComissaoRecebida(id){
  const r = await sb.from('comissoes_rt').update({ status:'recebido', data_recebimento: dataLocalISO() }).eq('id', id);
  if(checarErro(r, 'marcar comissão recebida')) return;
  loadEntradas();
}

async function excluirComissaoRT(id){
  await excluirComConfirmacao('comissoes_rt', id, 'essa comissão', () => loadEntradas());
}

/* ================= DESPESAS FIXAS (se repetem todo mês) ================= */
async function abrirDespesasFixas(){
  const { data: fixas } = await sb.from('despesas_fixas').select('*').order('dia_vencimento');

  abrirModal(`
    <p class="label" style="margin-bottom:6px;">Despesas fixas do mês</p>
    <p class="muted" style="margin-top:0;margin-bottom:14px;">Cadastre uma vez (aluguel, internet, contador...) e o sistema lança sozinho todo mês, na data certa.</p>

    <form onsubmit="criarDespesaFixa(event)" style="background:var(--paper);border-radius:10px;padding:12px;margin-bottom:16px;">
      <input id="dfDescricao" required placeholder="Descrição (ex: Aluguel do escritório)" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:8px;" />
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <input id="dfCategoria" placeholder="Categoria" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" />
        <input id="dfValor" required placeholder="Valor" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" />
        <input id="dfDia" type="number" min="1" max="28" value="10" title="Dia do vencimento" style="width:80px;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" />
      </div>
      <button class="btn" style="width:100%;">+ Adicionar despesa fixa</button>
    </form>

    <div style="max-height:280px;overflow-y:auto;">
      ${(fixas||[]).length===0
        ? '<p class="muted">Nenhuma despesa fixa cadastrada.</p>'
        : fixas.map(f => `
          <div class="quicklink-item">
            <div>
              <p style="margin:0;font-size:13.5px;${f.ativa?'':'opacity:.5;text-decoration:line-through;'}">${esc(f.descricao)}</p>
              <p style="margin:2px 0 0;font-size:12px;color:var(--graphite);">${fmtMoeda(f.valor)} · todo dia ${f.dia_vencimento}${f.categoria?` · ${esc(f.categoria)}`:''}</p>
            </div>
            <span style="display:flex;gap:10px;">
              <button class="edit-link" onclick="alternarDespesaFixa('${f.id}', ${f.ativa})">${f.ativa?'pausar':'ativar'}</button>
              <button class="remove-link" onclick="excluirDespesaFixa('${f.id}')">remover</button>
            </span>
          </div>`).join('')}
    </div>
    <div class="form-actions" style="margin-top:16px;">
      <button class="btn-ghost" onclick="fecharModalEditar()">Fechar</button>
    </div>
  `);
}

async function criarDespesaFixa(e){
  e.preventDefault();
  const valor = parseValorBR(document.getElementById('dfValor').value);
  if(isNaN(valor)){ alert('Digita um valor válido.'); return; }
  const r = await sb.from('despesas_fixas').insert({
    descricao: document.getElementById('dfDescricao').value.trim(),
    categoria: document.getElementById('dfCategoria').value.trim() || null,
    valor,
    dia_vencimento: Number(document.getElementById('dfDia').value) || 1,
  });
  if(checarErro(r, 'criar despesa fixa')) return;
  abrirDespesasFixas();
}

async function alternarDespesaFixa(id, ativa){
  const r = await sb.from('despesas_fixas').update({ ativa: !ativa }).eq('id', id);
  if(checarErro(r, 'atualizar despesa fixa')) return;
  abrirDespesasFixas();
}

async function excluirDespesaFixa(id){
  if(!confirm('Remover essa despesa fixa? As despesas que ela já lançou continuam registradas.')) return;
  await sb.from('despesas_fixas').delete().eq('id', id);
  abrirDespesasFixas();
}

/* Lança as despesas fixas do mês corrente — roda ao abrir o sistema */
async function gerarDespesasFixas(){
  const { data: fixas } = await sb.from('despesas_fixas').select('*').eq('ativa', true);
  if(!fixas || fixas.length===0) return;

  const hoje = new Date();
  const ano = hoje.getFullYear(), mes = hoje.getMonth();
  const novas = [], idsGerados = [];

  for(const f of fixas){
    const vencimento = dataLocalISO(new Date(ano, mes, f.dia_vencimento));
    // só lança se ainda não lançou a deste mês
    if(f.ultima_geracao && f.ultima_geracao.slice(0,7) === vencimento.slice(0,7)) continue;
    novas.push({ descricao: f.descricao, categoria: f.categoria, valor: f.valor, vencimento, despesa_fixa_id: f.id });
    idsGerados.push({ id: f.id, data: vencimento });
  }

  if(novas.length > 0){
    await sb.from('despesas').insert(novas);
    for(const g of idsGerados){
      await sb.from('despesas_fixas').update({ ultima_geracao: g.data }).eq('id', g.id);
    }
  }
}

/* ================= COMPARATIVO ENTRE PROJETOS ================= */
async function loadFinanceiroPorProjeto(){
  const { data: linhas } = await sb.from('v_financeiro_projetos').select('*');
  const cont = document.getElementById('tabelaFinProjetos');

  if(!linhas || linhas.length===0){
    cont.innerHTML = '<tr><td colspan="6" class="muted">Nenhum projeto com movimentação ainda.</td></tr>';
    return;
  }

  const comLucro = linhas.map(l => {
    const custos = Number(l.despesas_pagas) + Number(l.custo_horas);
    const lucro = Number(l.recebido) + Number(l.comissoes_recebidas) - custos;
    return { ...l, custos, lucro };
  }).sort((a,b) => b.lucro - a.lucro);

  cont.innerHTML = comLucro.map(l => `
    <tr style="cursor:pointer;" onclick="navigate('projeto-detalhe',{projetoId:'${l.projeto_id}'})">
      <td><p style="margin:0;">${esc(l.projeto_nome)}</p><p style="margin:2px 0 0;font-size:11.5px;color:var(--graphite);">${esc(l.cliente_nome||'')}</p></td>
      <td>${fmtMoeda(l.contratado)}</td>
      <td style="color:${CORES.pago};">${fmtMoeda(l.recebido)}${Number(l.comissoes_recebidas)>0?`<br><span style="font-size:11px;color:var(--graphite);">+${fmtMoeda(l.comissoes_recebidas)} RT</span>`:''}</td>
      <td style="color:${CORES.pendente};">${fmtMoeda(l.a_receber)}</td>
      <td style="color:${CORES.atrasado};">${fmtMoeda(l.custos)}</td>
      <td style="font-weight:600;color:${l.lucro>=0?CORES.pago:CORES.atrasado};">${fmtMoeda(l.lucro)}</td>
    </tr>`).join('');
}

/* ================= TEMPLATES DE FÁBRICA =================
   Modelos prontos de estrutura de projeto. Ao criar um projeto a partir
   de um deles, as etapas (e o checklist inicial de cada uma) já vêm montadas
   — e podem ser editadas normalmente depois. */
const TEMPLATES_FABRICA = {
  interiores: {
    nome: 'Interiores completo',
    descricao: 'Residencial com projeto executivo',
    etapas: [
      { nome:'Briefing e levantamento', tarefas:['Reunião de briefing','Levantamento métrico no local','Registro fotográfico','Montar programa de necessidades'] },
      { nome:'Estudo preliminar', tarefas:['Estudo de layout','Moodboard de referências','Apresentação ao cliente','Ajustes do layout'] },
      { nome:'Anteprojeto e 3D', tarefas:['Modelagem 3D','Imagens realistas','Apresentação das imagens','Ajustes solicitados'] },
      { nome:'Projeto executivo', tarefas:['Planta de layout','Planta de demolição e construção','Projeto de iluminação','Planta de forro','Detalhamento de marcenaria','Detalhamento de marmoraria','Paginação de revestimentos','Projeto de pintura','Memorial descritivo'] },
      { nome:'Acompanhamento', tarefas:['Visita técnica de obra','Alinhamento com fornecedores','Visita de ambientação e fotografia'] },
    ],
  },
  reforma: {
    nome: 'Reforma',
    descricao: 'Reforma com demolição',
    etapas: [
      { nome:'Briefing e levantamento', tarefas:['Reunião de briefing','Levantamento do existente','Registro fotográfico','Checar viabilidade estrutural'] },
      { nome:'Planta de demolição', tarefas:['Planta do existente','Planta de demolição','Planta de construção','Validar com engenheiro'] },
      { nome:'Estudo preliminar', tarefas:['Estudo de layout','Moodboard','Apresentação ao cliente','Ajustes'] },
      { nome:'Projeto executivo', tarefas:['Planta de layout','Projeto de iluminação','Planta de forro','Detalhamento de marcenaria','Paginação de revestimentos','Projeto de pintura','Planta de pontos elétricos e hidráulicos'] },
      { nome:'Acompanhamento de obra', tarefas:['Visita de início de obra','Acompanhamento de marcenaria','Visita de vistoria final','Ambientação e fotografia'] },
    ],
  },
  comercial: {
    nome: 'Comercial',
    descricao: 'Loja, clínica, escritório',
    etapas: [
      { nome:'Briefing comercial', tarefas:['Reunião de briefing','Entender operação e fluxo','Levantamento no local','Checar normas e acessibilidade'] },
      { nome:'Estudo de layout e fluxo', tarefas:['Estudo de layout','Estudo de fluxo de clientes','Moodboard e conceito','Apresentação ao cliente'] },
      { nome:'Anteprojeto e 3D', tarefas:['Modelagem 3D','Imagens realistas','Apresentação','Ajustes'] },
      { nome:'Projeto executivo', tarefas:['Planta de layout','Projeto de iluminação','Planta de forro','Detalhamento de marcenaria','Paginação de revestimentos','Projeto de pintura','Detalhamento de balcões e vitrines'] },
      { nome:'Comunicação visual', tarefas:['Projeto de fachada','Sinalização interna','Detalhamento de letreiro','Orçamento com fornecedor'] },
    ],
  },
  ambiente: {
    nome: 'Ambiente único',
    descricao: 'Cozinha, closet, banheiro',
    etapas: [
      { nome:'Briefing do ambiente', tarefas:['Reunião de briefing','Medição do ambiente','Registro fotográfico'] },
      { nome:'Estudo e 3D', tarefas:['Estudo de layout','Modelagem 3D','Apresentação ao cliente','Ajustes'] },
      { nome:'Detalhamento de marcenaria', tarefas:['Vistas e cortes','Detalhamento de ferragens','Especificação de materiais','Envio ao marceneiro'] },
      { nome:'Entrega', tarefas:['Conferência do projeto','Entrega dos arquivos','Termo de finalização'] },
    ],
  },
};

function abrirEscolhaTemplate(){
  abrirModal(`
    <p class="label" style="margin-bottom:6px;">Começar a partir de um modelo</p>
    <p class="muted" style="margin-top:0;margin-bottom:16px;">Escolha um modelo e o projeto já nasce com as etapas e o checklist montados. Dá pra editar tudo depois.</p>
    <div class="tpl-grid">
      ${Object.entries(TEMPLATES_FABRICA).map(([chave, t]) => `
        <div class="tpl-card" onclick="selecionarTemplate('${chave}')">
          <h3>${esc(t.nome)}</h3>
          <p>${esc(t.descricao)}</p>
          <ol>${t.etapas.map(e => `<li>${esc(e.nome)}</li>`).join('')}</ol>
          <p class="tpl-rodape">${t.etapas.length} etapas · ${t.etapas.reduce((s,e)=>s+e.tarefas.length,0)} tarefas</p>
        </div>`).join('')}
    </div>
    <div class="form-actions" style="margin-top:18px;">
      <button class="btn-ghost" onclick="limparTemplateEscolhido()">Começar do zero</button>
      <button class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
    </div>
  `);
}

let templateEscolhido = null;

function selecionarTemplate(chave){
  templateEscolhido = chave;
  const t = TEMPLATES_FABRICA[chave];
  document.getElementById('npTemplateEscolhido').textContent = `Modelo: ${t.nome}`;
  document.getElementById('npTemplateEscolhido').style.display = '';
  document.getElementById('npModelo').value = '';
  fecharModalEditar();
}

function limparTemplateEscolhido(){
  templateEscolhido = null;
  const el = document.getElementById('npTemplateEscolhido');
  if(el){ el.textContent = ''; el.style.display = 'none'; }
  if(!document.getElementById('modalEditar').classList.contains('hidden')) fecharModalEditar();
}

/* Cria as etapas e tarefas do template dentro do projeto recém-criado */
async function aplicarTemplateFabrica(chave, projetoId){
  const t = TEMPLATES_FABRICA[chave];
  if(!t) return;

  const linhasEtapas = t.etapas.map((e, i) => ({
    projeto_id: projetoId,
    nome: e.nome,
    ordem: i,
    status: i === 0 ? 'em_andamento' : 'pendente',
  }));

  const resultado = await sb.from('etapas').insert(linhasEtapas).select('id,nome');
  if(checarErro(resultado, 'criar etapas do modelo')) return;

  const mapaEtapa = new Map((resultado.data||[]).map(e => [e.nome, e.id]));
  const linhasTarefas = [];
  t.etapas.forEach(e => {
    const etapaId = mapaEtapa.get(e.nome);
    if(!etapaId) return;
    e.tarefas.forEach((titulo, i) => {
      linhasTarefas.push({ projeto_id: projetoId, etapa_id: etapaId, titulo, ordem_manual: (i+1)*100 });
    });
  });

  if(linhasTarefas.length > 0){
    const r = await sb.from('tarefas').insert(linhasTarefas);
    checarErro(r, 'criar tarefas do modelo');
  }
}

/* ================= CONFIGURAÇÕES DO SISTEMA ================= */
let configSistema = null;

/* Lê as configurações do banco e aplica nas variáveis que o sistema usa.
   Chamado uma vez ao abrir o sistema. */
async function carregarConfigSistema(){
  const { data, error } = await sb.from('config_sistema').select('*').eq('id', 1).maybeSingle();
  if(error || !data) return;   // sem config salva, seguem os valores padrão
  configSistema = data;

  DIAS_ALERTA_PRAZO = data.dias_alerta_prazo ?? DIAS_ALERTA_PRAZO;
  DIAS_ALERTA_ANIVERSARIO = data.dias_alerta_aniversario ?? DIAS_ALERTA_ANIVERSARIO;
  DIAS_MOSTRAR_CONCLUIDAS = data.dias_mostrar_concluidas ?? DIAS_MOSTRAR_CONCLUIDAS;
  if(data.google_calendar_email) GOOGLE_CALENDAR_EMAIL = data.google_calendar_email;
}

function cronometroPorTarefaAtivo(){
  return configSistema ? !!configSistema.cronometro_por_tarefa : false;
}

async function loadConfiguracoes(){
  const { data } = await sb.from('config_sistema').select('*').eq('id', 1).maybeSingle();
  const c = data || {};
  document.getElementById('cfCronometroTarefa').checked = !!c.cronometro_por_tarefa;
  document.getElementById('cfDiasPrazo').value = c.dias_alerta_prazo ?? 3;
  document.getElementById('cfDiasAniversario').value = c.dias_alerta_aniversario ?? 15;
  document.getElementById('cfDiasConcluidas').value = c.dias_mostrar_concluidas ?? 30;
  document.getElementById('cfNomeEscritorio').value = c.nome_escritorio || 'SAMI Arquitetura';
  document.getElementById('cfCidade').value = c.cidade_padrao || 'Jundiaí';
  document.getElementById('cfCnpj').value = c.escritorio_cnpj || '';
  document.getElementById('cfEndereco').value = c.escritorio_endereco || '';
  document.getElementById('cfTelefone').value = c.escritorio_telefone || '';
  document.getElementById('cfEmail').value = c.escritorio_email || '';
  document.getElementById('cfSite').value = c.escritorio_site || '';
  document.getElementById('cfResponsaveis').value = c.escritorio_responsaveis || '';
  window._logoEscritorio = c.escritorio_logo_url || null;
  mostrarLogoEscritorio();
  document.getElementById('cfValorHora').value = c.valor_hora_tecnica ? String(c.valor_hora_tecnica).replace('.', ',') : '';
  document.getElementById('cfGoogleEmail').value = c.google_calendar_email || '';
  document.getElementById('configSalvo').textContent = '';
}

/* Logo do escritório: sobe pro storage e só vale depois de clicar em Salvar */
function mostrarLogoEscritorio(){
  const url = window._logoEscritorio || new URL('logo-sami.png', window.location.href).href;
  document.getElementById('cfLogoPreview').innerHTML = `<img src="${esc(url)}" alt="Logo" style="max-width:100%;max-height:100%;object-fit:contain;" />`;
}
async function enviarLogoEscritorio(input){
  const file = input.files && input.files[0];
  if(!file) return;
  if(file.size > 3 * 1024 * 1024){ alert('A imagem está muito grande (máximo 3 MB).'); input.value = ''; return; }
  const ext = (file.name.split('.').pop() || 'png').toLowerCase();
  const nomeArquivo = `escritorio/logo-${Date.now()}.${ext}`;
  const { error } = await sb.storage.from('projetos-fotos').upload(nomeArquivo, file, { upsert: true });
  input.value = '';
  if(error){ alert('Não consegui enviar a logo: ' + error.message); return; }
  const { data } = sb.storage.from('projetos-fotos').getPublicUrl(nomeArquivo);
  window._logoEscritorio = data?.publicUrl || null;
  mostrarLogoEscritorio();
  document.getElementById('configSalvo').textContent = 'Logo enviada. Clique em Salvar para aplicar.';
}
function removerLogoEscritorio(){
  window._logoEscritorio = null;
  mostrarLogoEscritorio();
  document.getElementById('configSalvo').textContent = 'Logo padrão selecionada. Clique em Salvar para aplicar.';
}

async function salvarConfiguracoes(e){
  e.preventDefault();
  const valorHora = document.getElementById('cfValorHora').value.trim();
  const vazioNulo = id => document.getElementById(id).value.trim() || null;

  const basicos = {
    cronometro_por_tarefa: document.getElementById('cfCronometroTarefa').checked,
    dias_alerta_prazo: Number(document.getElementById('cfDiasPrazo').value) || 3,
    dias_alerta_aniversario: Number(document.getElementById('cfDiasAniversario').value) || 15,
    dias_mostrar_concluidas: Number(document.getElementById('cfDiasConcluidas').value) || 30,
    nome_escritorio: document.getElementById('cfNomeEscritorio').value.trim() || 'SAMI Arquitetura',
    cidade_padrao: document.getElementById('cfCidade').value.trim() || 'Jundiaí',
    valor_hora_tecnica: valorHora ? parseValorBR(valorHora) : null,
    google_calendar_email: document.getElementById('cfGoogleEmail').value.trim() || null,
  };
  const dadosEscritorio = {
    escritorio_cnpj: vazioNulo('cfCnpj'),
    escritorio_endereco: vazioNulo('cfEndereco'),
    escritorio_telefone: formatarTelefoneBR(document.getElementById('cfTelefone').value.trim()) || null,
    escritorio_email: vazioNulo('cfEmail'),
    escritorio_site: vazioNulo('cfSite'),
    escritorio_responsaveis: vazioNulo('cfResponsaveis'),
    escritorio_logo_url: window._logoEscritorio || null,
  };

  let resultado = await sb.from('config_sistema').update({ ...basicos, ...dadosEscritorio }).eq('id', 1);
  let semSql45 = false;
  if(resultado.error && /escritorio_|column|schema cache/i.test(resultado.error.message || '')){
    // O SQL 45 ainda não foi rodado: salva o que já existia e avisa
    semSql45 = true;
    resultado = await sb.from('config_sistema').update(basicos).eq('id', 1);
  }
  if(checarErro(resultado, 'salvar configurações')) return;

  await carregarConfigSistema();
  const aviso = document.getElementById('configSalvo');
  if(semSql45){
    aviso.textContent = 'Salvo, mas os dados do escritório não foram: falta rodar o SQL 45 no Supabase.';
    return;
  }
  aviso.textContent = 'Salvo!';
  setTimeout(() => { aviso.textContent = ''; }, 2500);
}

/* ================= CRONÔMETRO POR ETAPA =================
   Várias pessoas podem cronometrar a mesma etapa ao mesmo tempo —
   cada registro guarda quem rodou, então um não interfere no outro. */

function renderCronometroEtapa(et){
  const rodando = (window._temposEtapaAbertos || []).filter(t => t.etapa_id === et.id);
  const totalSeg = window._tempoTotalPorEtapa?.get(et.id) || 0;
  const equipe = window._equipeAtiva || [];

  return `<div class="cron-etapa">
    <div class="cron-etapa-topo">
      <p class="mono cron-etapa-label">Tempo nessa etapa</p>
      <span class="mono cron-etapa-total">${totalSeg > 0 ? fmtHoras(totalSeg) : '—'}</span>
    </div>

    ${rodando.length > 0 ? `
      <div class="cron-rodando-lista">
        ${rodando.map(r => `
          <div class="cron-rodando">
            <span class="timer-dot"></span>
            <span class="cron-rodando-txt"><b>${esc(r.equipe?.nome||'')}</b> desde ${new Date(r.inicio).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</span>
            <button class="timer-stop" onclick="pararCronometroEtapa('${r.id}')">■ Parar</button>
          </div>`).join('')}
      </div>` : ''}

    <div class="cron-etapa-acao">
      <select id="cron-et-${et.id}" class="timer-select">
        <option value="">Quem vai trabalhar nessa etapa?</option>
        ${equipe.filter(m => !rodando.some(r => r.equipe_id === m.id))
                .map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}
      </select>
      <button class="timer-go" onclick="iniciarCronometroEtapa('${et.id}')">▶ Iniciar</button>
    </div>
  </div>`;
}

/* Núcleo compartilhado por quem chama o cronômetro de etapa — tanto pela aba
   Etapas dentro do projeto quanto pelo play direto no card do Kanban de Tarefas.
   Atualiza as duas telas (a que estiver visível reflete na hora, a outra já
   fica certa quando você voltar pra ela). */
async function iniciarCronometroEtapaComEquipe(etapaId, equipeId){
  // Uma pessoa não pode ter dois cronômetros rodando ao mesmo tempo
  const { data: jaRodando } = await sb.from('tarefas_tempo')
    .select('id, etapas(nome), tarefas(titulo)')
    .eq('equipe_id', equipeId).is('fim', null).maybeSingle();

  if(jaRodando){
    const onde = jaRodando.etapas?.nome || jaRodando.tarefas?.titulo || 'outro lugar';
    if(!confirm(`Essa pessoa já tem um cronômetro rodando em "${onde}". Parar aquele e começar esse?`)) return;
    await sb.from('tarefas_tempo').update({ fim: new Date().toISOString() }).eq('id', jaRodando.id);
  }

  const resultado = await sb.from('tarefas_tempo').insert({
    etapa_id: etapaId, equipe_id: equipeId, inicio: new Date().toISOString(),
  });
  if(checarErro(resultado, 'iniciar cronômetro da etapa')) return;
  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
  loadTarefas();
  carregarCronometrosGlobais();
}

async function iniciarCronometroEtapa(etapaId){
  const sel = document.getElementById('cron-et-'+etapaId);
  const equipeId = sel ? sel.value : null;
  if(!equipeId){
    const temEquipe = (window._equipeAtiva||[]).length > 0;
    alert(temEquipe
      ? 'Escolhe quem vai trabalhar nessa etapa antes de iniciar o cronômetro.'
      : 'Cadastre pelo menos uma pessoa ativa em "Equipe" antes de usar o cronômetro.');
    if(sel) sel.focus();
    return;
  }
  await iniciarCronometroEtapaComEquipe(etapaId, equipeId);
}

/* Play direto no card compacto do Kanban de Tarefas — mesmo fluxo, só que o
   "quem vai trabalhar" vem do seletorzinho que abre dentro do próprio card. */
async function iniciarCronometroEtapaKanban(etapaId, btnEl){
  const sel = btnEl.closest('.cron-kanban-picker')?.querySelector('select');
  const equipeId = sel ? sel.value : null;
  if(!equipeId){
    const temEquipe = (window._equipeAtiva||[]).length > 0;
    alert(temEquipe
      ? 'Escolhe quem vai trabalhar nessa etapa antes de iniciar o cronômetro.'
      : 'Cadastre pelo menos uma pessoa ativa em "Equipe" antes de usar o cronômetro.');
    if(sel) sel.focus();
    return;
  }
  await iniciarCronometroEtapaComEquipe(etapaId, equipeId);
}

async function pararCronometroEtapa(tempoId){
  const resultado = await sb.from('tarefas_tempo').update({ fim: new Date().toISOString() }).eq('id', tempoId);
  if(checarErro(resultado, 'parar cronômetro')) return;
  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
  loadTarefas();
  carregarCronometrosGlobais();
}

/* ---- Aviso global de cronômetro rodando (aparece em qualquer tela) ---- */
async function carregarCronometrosGlobais(){
  const cont = document.getElementById('cronometroGlobalAviso');
  if(!cont) return;
  const { data: rodando } = await sb.from('tarefas_tempo')
    .select('id,etapa_id,tarefa_id,inicio,equipe(nome),etapas(nome,projeto_id,projetos(nome)),tarefas(titulo,projeto_id,projetos(nome))')
    .is('fim', null)
    .order('inicio');
  window._cronometrosGlobaisAbertos = rodando || [];
  renderCronometrosGlobais();
}

function renderCronometrosGlobais(){
  const cont = document.getElementById('cronometroGlobalAviso');
  if(!cont) return;
  const rodando = window._cronometrosGlobaisAbertos || [];
  if(rodando.length === 0){
    cont.classList.add('hidden');
    cont.innerHTML = '';
    return;
  }
  cont.classList.remove('hidden');
  cont.innerHTML = `
    <div class="cron-global">
      <p class="cron-global-titulo"><span class="timer-dot" style="background:var(--alert);animation:timerPulse 1.4s ease-in-out infinite;"></span>${rodando.length>1 ? rodando.length+' cronômetros rodando' : 'Cronômetro rodando'} — não esquece de parar antes de sair</p>
      ${rodando.map(r => {
        const projeto = r.etapas?.projetos?.nome || r.tarefas?.projetos?.nome || '';
        const onde = r.etapas ? `etapa <b>${esc(r.etapas.nome)}</b>` : r.tarefas ? `tarefa <b>${esc(r.tarefas.titulo)}</b>` : 'tempo';
        const projetoId = r.etapas?.projeto_id || r.tarefas?.projeto_id || null;
        const minutos = Math.max(0, Math.round((Date.now() - new Date(r.inicio).getTime())/60000));
        const decorrido = minutos < 60 ? `${minutos} min` : `${Math.floor(minutos/60)}h${String(minutos%60).padStart(2,'0')}`;
        return `<div class="cron-global-item">
          <span class="cron-global-txt"><b>${esc(r.equipe?.nome||'')}</b> em ${onde}${projeto?' · '+esc(projeto):''} — ${decorrido}</span>
          ${projetoId ? `<button type="button" class="btn-ghost" style="font-size:11.5px;padding:2px 6px;text-decoration:underline;" onclick="navigate('projeto-detalhe',{projetoId:'${projetoId}'})">Abrir</button>` : ''}
          <button type="button" class="timer-stop" onclick="pararCronometroGlobal('${r.id}')">■ Parar</button>
        </div>`;
      }).join('')}
    </div>`;
}

async function pararCronometroGlobal(tempoId){
  const resultado = await sb.from('tarefas_tempo').update({ fim: new Date().toISOString() }).eq('id', tempoId);
  if(checarErro(resultado, 'parar cronômetro')) return;
  carregarCronometrosGlobais();
  if(projetoAtualId) loadProjetoDetalhe(projetoAtualId);
  loadTarefas();
}

/* ================= CONCLUIR PROJETO ================= */
async function concluirProjetoAtual(){
  if(!dadosProjetoAtual) return;

  // Avisa se ainda tem coisa em aberto, mas não impede
  const [{ data: tarefasAbertas }, { data: parcelasAbertas }] = await Promise.all([
    sb.from('tarefas').select('id').eq('projeto_id', projetoAtualId).neq('status','concluida').eq('arquivada', false),
    sb.from('financeiro_parcelas').select('id,valor').eq('projeto_id', projetoAtualId).neq('status','pago'),
  ]);

  const pendencias = [];
  if((tarefasAbertas||[]).length > 0) pendencias.push(`${tarefasAbertas.length} tarefa(s) ainda não concluída(s)`);
  if((parcelasAbertas||[]).length > 0){
    const total = parcelasAbertas.reduce((s,p) => s + Number(p.valor), 0);
    pendencias.push(`${fmtMoeda(total)} ainda a receber`);
  }

  const texto = pendencias.length > 0
    ? `Concluir "${dadosProjetoAtual.nome}"?\n\nAtenção, ainda há:\n• ${pendencias.join('\n• ')}\n\nO projeto sai da contagem de "em andamento", mas continua acessível e o que está a receber continua no financeiro.`
    : `Concluir "${dadosProjetoAtual.nome}"?\n\nEle sai da contagem de projetos em andamento, mas continua acessível em Projetos.`;

  if(!confirm(texto)) return;

  const r = await sb.from('projetos').update({ status: 'concluido' }).eq('id', projetoAtualId);
  if(checarErro(r, 'concluir projeto')) return;
  loadProjetoDetalhe(projetoAtualId);
}

/* Mostra o botão de concluir e o aviso quando o projeto está pronto */
function atualizarAvisoProjetoPronto(projeto, execucao){
  const btn = document.getElementById('btnConcluirProjeto');
  const aviso = document.getElementById('avisoProjetoPronto');
  if(!btn || !aviso) return;

  const emAndamento = projeto.status === 'em_andamento';
  const tudoFeito = execucao && execucao.percentual_execucao >= 100 && execucao.total_tarefas > 0;

  btn.style.display = emAndamento ? '' : 'none';
  aviso.classList.toggle('hidden', !(emAndamento && tudoFeito));
}

/* ================= TAREFAS DO ESCRITÓRIO (tela Início) ================= */
function renderTarefasEscritorio(tarefas){
  const cont = document.getElementById('tarefasEscritorio');
  if(!cont) return;

  const doEscritorio = (tarefas||[]).filter(t => !t.projeto_id);
  if(doEscritorio.length === 0){
    cont.innerHTML = '<p class="muted" style="padding:16px;font-size:13px;">Nada pendente no escritório.</p>';
    return;
  }

  const hojeStr = dataLocalISO();
  cont.innerHTML = doEscritorio.slice(0,8).map(t => {
    const atrasada = t.prazo && t.prazo < hojeStr;
    return `<div class="linha-item" style="padding:10px 14px;">
      <input type="checkbox" onchange="concluirTarefaEscritorio('${t.id}')" style="width:16px;height:16px;accent-color:var(--sage);flex-shrink:0;cursor:pointer;" />
      <div class="linha-txt">
        <p style="font-size:13.5px;">${esc(t.titulo)}</p>
        ${t.prazo ? `<span style="color:${atrasada?'var(--alert)':'var(--graphite)'};">${fmtDataBR(t.prazo)}</span>` : ''}
      </div>
    </div>`;
  }).join('') + (doEscritorio.length>8?`<p class="muted" style="font-size:11.5px;padding:6px 14px 2px;">+${doEscritorio.length-8} outras</p>`:'');
}

async function criarTarefaEscritorio(e){
  e.preventDefault();
  const titulo = document.getElementById('teTitulo').value.trim();
  if(!titulo) return;
  const r = await sb.from('tarefas').insert({
    titulo,
    projeto_id: null,
    prazo: document.getElementById('tePrazo').value || null,
  });
  if(checarErro(r, 'criar tarefa do escritório')) return;
  e.target.reset();
  toggleForm('formTarefaEscritorio', false);
  loadInicio();
}

async function concluirTarefaEscritorio(id){
  const r = await sb.from('tarefas').update({
    status: 'concluida',
    concluida_em: new Date().toISOString(),
  }).eq('id', id);
  if(checarErro(r, 'concluir tarefa')) return;
  loadInicio();
}

/* ================= PROPOSTA COMERCIAL ================= */
const STATUS_PROPOSTA_LABEL = { rascunho:'Rascunho', enviada:'Enviada', vista:'Vista', aceita:'Aceita', expirada:'Expirada' };
const STATUS_PROPOSTA_COR = { rascunho:'var(--graphite)', enviada:'var(--clay)', vista:'var(--terracotta)', aceita:'var(--sage)', expirada:'var(--alert)' };
const TIPO_PROPOSTA_LABEL = { completo:'Projeto Completo', arquitetonico:'Projeto Arquitetônico', reforma:'Projeto de Reforma', interiores:'Projeto de Interiores', consultoria:'Consultoria' };

/* A proposta "expira" só pro link do cliente — continua toda visível aqui dentro. */
function propostaExpirada(p){
  if(!p || p.status === 'aceita' || !p.enviada_em) return false;
  const limite = new Date(p.enviada_em).getTime() + (p.validade_dias || 30) * 86400000;
  return Date.now() > limite;
}
function statusExibidoProposta(p){
  return propostaExpirada(p) ? 'expirada' : p.status;
}
function linkPropostaPublica(token){
  return new URL('proposta.html', window.location.href).href + '?token=' + token;
}
function copiarLinkProposta(link){
  navigator.clipboard.writeText(link).then(() => alert('Link copiado!'));
}

/* Gera o texto exibido a partir do número de dias úteis.
   0 (ou vazio) = início imediato. */
function textoQuandoPorDias(dias){
  const n = Number(dias);
  if(!n || n <= 0) return 'início imediato';
  return n === 1 ? '1 dia útil' : `${n} dias úteis`;
}

/* Clona os modelos de etapa (por tipo) e o bônus padrão pra dentro
   de uma proposta recém-criada — ela só ajusta os dias e o que for
   diferente naquele caso específico. */
async function clonarModelosParaProposta(propostaId, tipo){
  const { data: modelos } = await sb.from('proposta_modelo_etapas')
    .select('*, proposta_modelo_etapa_produtos(texto,ordem)')
    .eq('tipo', tipo).order('ordem');

  for(const m of (modelos||[])){
    const resultado = await sb.from('proposta_etapas').insert({
      proposta_id: propostaId,
      ordem: m.ordem,
      nome: m.nome,
      quando_dias: m.quando_dias,
      quando: textoQuandoPorDias(m.quando_dias),
      paragrafo: m.paragrafo,
      nota: m.nota,
    }).select('id').single();
    if(resultado.error || !resultado.data) continue;
    const produtos = (m.proposta_modelo_etapa_produtos||[]).slice().sort((a,b)=>a.ordem-b.ordem);
    if(produtos.length > 0){
      await sb.from('proposta_etapa_produtos').insert(produtos.map(p => ({ etapa_id: resultado.data.id, texto: p.texto, ordem: p.ordem })));
    }
  }

  const { data: bonusModelo } = await sb.from('proposta_modelo_bonus').select('*').order('ordem');
  if((bonusModelo||[]).length > 0){
    await sb.from('proposta_bonus').insert(bonusModelo.map(b => ({ proposta_id: propostaId, texto: b.texto, ordem: b.ordem })));
    await sb.from('propostas').update({ mostrar_bonus: true }).eq('id', propostaId);
  }
}

/* ---- Pacotes da proposta (Pocket / Essencial / Premium) ---- */
const PACOTES_PADRAO_PROPOSTA = ['Pocket', 'Essencial', 'Premium'];

async function criarPacotesPadraoProposta(propostaId){
  try{
    const { data: existentes, error: erroBusca } = await sb.from('proposta_pacotes').select('id').eq('proposta_id', propostaId).limit(1);
    if(erroBusca) return { ok: false, erro: erroBusca };
    if(existentes && existentes.length) return { ok: true };
    const { error: erroInsert } = await sb.from('proposta_pacotes').insert(PACOTES_PADRAO_PROPOSTA.map((nome, i) => ({
      proposta_id: propostaId, nome, valor: null, ordem: i, ativo: nome === 'Essencial', itens: '',
    })));
    if(erroInsert) return { ok: false, erro: erroInsert };
    return { ok: true };
  }catch(e){ return { ok: false, erro: e }; }
}

async function carregarPacotesProposta(propostaId){
  try{
    const { data, error } = await sb.from('proposta_pacotes').select('*').eq('proposta_id', propostaId).order('ordem');
    if(error) return { ok: false, pacotes: [] };
    return { ok: true, pacotes: data || [] };
  }catch(e){ return { ok: false, pacotes: [] }; }
}

function renderPacotesEditor(pacotes){
  const cont = document.getElementById('pdPacotesEditor');
  cont.innerHTML = pacotes.map(pk => `
    <div class="card" data-pacote-id="${pk.id}" style="margin-bottom:10px;background:var(--paper);">
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;margin-bottom:8px;cursor:pointer;">
        <input type="checkbox" class="pk-ativo" ${pk.ativo ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--terracotta);" />
        Mostrar este pacote pro cliente
      </label>
      <div style="display:flex;gap:8px;margin-bottom:8px;">
        <div style="flex:2;">
          <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Tipo do pacote</label>
          <select class="pk-nome" style="width:100%;">
            ${['Pocket','Essencial','Premium'].map(n => `<option value="${n}" ${pk.nome === n ? 'selected' : ''}>${n}</option>`).join('')}
            ${!['Pocket','Essencial','Premium'].includes(pk.nome) && pk.nome ? `<option value="${esc(pk.nome)}" selected>${esc(pk.nome)}</option>` : ''}
          </select>
        </div>
        <div style="flex:1;">
          <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Valor (R$)</label>
          <input class="pk-valor" value="${pk.valor ? String(pk.valor).replace('.',',') : ''}" placeholder="ex: 8258" style="width:100%;" />
        </div>
        <div style="flex:1;">
          <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Prazo (dias úteis)</label>
          <input class="pk-prazo" type="number" min="0" value="${pk.prazo_dias ?? ''}" placeholder="ex: 45" style="width:100%;" />
        </div>
      </div>
      <textarea class="pk-itens" rows="3" placeholder="Itens inclusos, um por linha — ex: Levantamento e diagnóstico" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;font-family:inherit;">${esc(pk.itens || '')}</textarea>
    </div>`).join('');
}

async function salvarPacotesProposta(){
  const cards = Array.from(document.querySelectorAll('#pdPacotesEditor [data-pacote-id]'));
  for(const card of cards){
    const valor = card.querySelector('.pk-valor').value.trim();
    const prazo = card.querySelector('.pk-prazo').value.trim();
    const resultado = await sb.from('proposta_pacotes').update({
      nome: card.querySelector('.pk-nome').value.trim() || 'Pacote',
      valor: valor ? (parseValorBR(valor) || null) : null,
      prazo_dias: prazo ? Number(prazo) : null,
      ativo: card.querySelector('.pk-ativo').checked,
      itens: card.querySelector('.pk-itens').value.trim() || null,
    }).eq('id', card.dataset.pacoteId);
    if(resultado && resultado.error){
      // Coluna prazo_dias ainda não criada: salva o resto sem ela.
      if(erroColunaAusenteConteudo(resultado.error)){
        const retry = await sb.from('proposta_pacotes').update({
          nome: card.querySelector('.pk-nome').value.trim() || 'Pacote',
          valor: valor ? (parseValorBR(valor) || null) : null,
          ativo: card.querySelector('.pk-ativo').checked,
          itens: card.querySelector('.pk-itens').value.trim() || null,
        }).eq('id', card.dataset.pacoteId);
        if(retry && retry.error) return retry;
      } else return resultado;
    }
  }
  return { error: null };
}

/* ---- Cálculo interno do orçamento + PDFs do cálculo (até 3 opções) ----
   Interno: o cliente nunca vê horas, custos, reserva nem lucro.
   Os PDFs são os do outro sistema interno, um por opção/pacote. */
const ETAPAS_CALCULO = [
  { chave:'briefing', nome:'Briefing e levantamento' },
  { chave:'estudo', nome:'Estudo Preliminar' },
  { chave:'anteprojeto', nome:'Anteprojeto' },
  { chave:'executivo', nome:'Projeto Executivo' },
];
const PACOTES_CALCULO = [
  { chave:'pocket', nome:'Pocket', opcao:1 },
  { chave:'essencial', nome:'Essencial', opcao:2 },
  { chave:'premium', nome:'Premium', opcao:3 },
];
let _calculoDisponivel = false;
let _calculoPdfs = [];

function calculoPadrao(){
  const horas = {};
  ETAPAS_CALCULO.forEach(et => { horas[et.chave] = { pocket:0, essencial:0, premium:0 }; });
  return {
    area_m2:null, valor_hora:96.21, logistica:200,
    impostos_pct:6, reserva_pct:10, lucro_pct:20,
    horas, prazos:{ pocket:30, essencial:45, premium:60 },
  };
}
function numeroCalculo(v){
  if(v === null || v === undefined || v === '') return 0;
  const n = typeof v === 'number' ? v : parseValorBR(String(v));
  return isNaN(n) ? 0 : n;
}
function lerCalculoProposta(){
  const campo = id => document.getElementById(id)?.value ?? '';
  const horas = {};
  ETAPAS_CALCULO.forEach(et => {
    horas[et.chave] = {};
    PACOTES_CALCULO.forEach(pk => {
      horas[et.chave][pk.chave] = numeroCalculo(campo(`calcHora-${et.chave}-${pk.chave}`));
    });
  });
  const prazos = {};
  PACOTES_CALCULO.forEach(pk => { prazos[pk.chave] = numeroCalculo(campo(`calcPrazo-${pk.chave}`)) || null; });
  return {
    area_m2: campo('calcArea').trim() ? numeroCalculo(campo('calcArea')) : null,
    valor_hora: numeroCalculo(campo('calcValorHora')),
    logistica: numeroCalculo(campo('calcLogistica')),
    impostos_pct: numeroCalculo(campo('calcImpostos')),
    reserva_pct: numeroCalculo(campo('calcReserva')),
    lucro_pct: numeroCalculo(campo('calcLucro')),
    horas, prazos,
  };
}
function resultadoCalculo(calc, chavePacote){
  const horas = ETAPAS_CALCULO.reduce((s, et) => s + numeroCalculo(calc.horas?.[et.chave]?.[chavePacote]), 0);
  const base = horas * numeroCalculo(calc.valor_hora) + numeroCalculo(calc.logistica);
  const total = base * (1 + (numeroCalculo(calc.impostos_pct) + numeroCalculo(calc.reserva_pct) + numeroCalculo(calc.lucro_pct)) / 100);
  return { horas, total, porM2: calc.area_m2 > 0 ? total / calc.area_m2 : null };
}
function recalcularCalculoProposta(){
  const calc = lerCalculoProposta();
  PACOTES_CALCULO.forEach(pk => {
    const r = resultadoCalculo(calc, pk.chave);
    const totalEl = document.getElementById(`calcTotalHoras-${pk.chave}`);
    const valorEl = document.getElementById(`calcValor-${pk.chave}`);
    const detalheEl = document.getElementById(`calcDetalhe-${pk.chave}`);
    if(totalEl) totalEl.textContent = `${r.horas} h`;
    if(valorEl) valorEl.textContent = fmtMoeda(r.total);
    if(detalheEl) detalheEl.textContent = r.porM2 ? `${fmtMoeda(r.porM2)}/m²` : 'Informe a área para ver o valor por m²';
  });
}
function renderCalculoProposta(calc){
  const cont = document.getElementById('pdCalculoInterno');
  if(!cont) return;
  const valorCampo = v => v === null || v === undefined ? '' : String(v).replace('.', ',');
  cont.innerHTML = `
    <div class="calculo-campos">
      <div class="calculo-campo"><label>Área (m²)</label><input id="calcArea" value="${valorCampo(calc.area_m2)}" placeholder="ex: 100" oninput="recalcularCalculoProposta()" /></div>
      <div class="calculo-campo"><label>Valor da hora (R$)</label><input id="calcValorHora" value="${valorCampo(calc.valor_hora)}" oninput="recalcularCalculoProposta()" /></div>
      <div class="calculo-campo"><label>Logística (R$)</label><input id="calcLogistica" value="${valorCampo(calc.logistica)}" oninput="recalcularCalculoProposta()" /></div>
      <div class="calculo-campo"><label>Impostos · reserva · lucro (%)</label>
        <div style="display:flex;gap:5px;">
          <input id="calcImpostos" value="${valorCampo(calc.impostos_pct)}" title="Impostos %" oninput="recalcularCalculoProposta()" />
          <input id="calcReserva" value="${valorCampo(calc.reserva_pct)}" title="Reserva %" oninput="recalcularCalculoProposta()" />
          <input id="calcLucro" value="${valorCampo(calc.lucro_pct)}" title="Lucro %" oninput="recalcularCalculoProposta()" />
        </div>
      </div>
    </div>
    <div class="calculo-tabela">
      <div class="calculo-linha cabecalho"><span>Etapa</span>${PACOTES_CALCULO.map(pk => `<span style="text-align:center;">${pk.nome}</span>`).join('')}</div>
      ${ETAPAS_CALCULO.map(et => `
        <div class="calculo-linha"><span>${et.nome}</span>
          ${PACOTES_CALCULO.map(pk => `<span style="text-align:center;"><input id="calcHora-${et.chave}-${pk.chave}" type="number" min="0" step="0.5" value="${calc.horas?.[et.chave]?.[pk.chave] || ''}" placeholder="0" oninput="recalcularCalculoProposta()" /> h</span>`).join('')}
        </div>`).join('')}
      <div class="calculo-linha total"><span>Total de horas</span>${PACOTES_CALCULO.map(pk => `<span style="text-align:center;" id="calcTotalHoras-${pk.chave}">0 h</span>`).join('')}</div>
    </div>
    <div class="calculo-resultados">
      ${PACOTES_CALCULO.map(pk => `
        <div class="calculo-resultado ${pk.chave}">
          <div class="nome">${pk.nome}</div>
          <div class="valor" id="calcValor-${pk.chave}">R$ 0,00</div>
          <div class="detalhe" id="calcDetalhe-${pk.chave}"></div>
          <div class="prazo">Prazo sugerido <input id="calcPrazo-${pk.chave}" type="number" min="0" value="${calc.prazos?.[pk.chave] ?? ''}" /> dias úteis</div>
        </div>`).join('')}
    </div>
    <div style="display:flex;gap:9px;flex-wrap:wrap;align-items:center;margin-bottom:18px;">
      <button type="button" class="btn" onclick="aplicarCalculoAosPacotes()">Aplicar valores aos pacotes</button>
      <span class="muted" style="font-size:12.5px;">Preenche valor e prazo de cada pacote. Itens inclusos e liga/desliga não mudam. Depois é só salvar a proposta.</span>
    </div>
    <div style="border-top:1px solid var(--line);padding-top:16px;">
      <p class="label" style="margin-bottom:4px;">PDFs do cálculo de orçamento</p>
      <p class="muted" style="font-size:11.5px;margin:0 0 12px;">Só os PDFs do outro sistema interno, até 3 opções. Todos internos — não vão para o cliente.</p>
      <div class="calculo-pdfs" id="pdCalculoPdfs"></div>
    </div>`;
  recalcularCalculoProposta();
  renderPdfsCalculo();
}
function renderPdfsCalculo(){
  const cont = document.getElementById('pdCalculoPdfs');
  if(!cont) return;
  cont.innerHTML = PACOTES_CALCULO.map(pk => {
    const pdf = (_calculoPdfs || []).find(x => Number(x.opcao) === pk.opcao);
    if(!pdf) return `
      <div class="calculo-pdf vazio">
        <div class="nome">Opção ${pk.opcao} · ${pk.nome}</div>
        <div class="arquivo">Nenhum PDF ainda</div>
        <div class="data">${pk.opcao === 1 ? 'PDF do cálculo desta opção' : 'Use só quando houver esta opção'}</div>
        <label class="btn-ghost" style="border:1px solid var(--terracotta);border-radius:8px;color:var(--terracottaDark);font-weight:700;cursor:pointer;display:inline-block;">Enviar PDF
          <input type="file" accept="application/pdf,.pdf" class="hidden" onchange="enviarPdfCalculo(${pk.opcao}, this)" />
        </label>
      </div>`;
    return `
      <div class="calculo-pdf ${pk.chave}">
        <div class="nome">Opção ${pk.opcao} · ${pk.nome}</div>
        <div class="arquivo">${esc(pdf.nome_arquivo || 'calculo.pdf')}</div>
        <div class="data">${pdf.criado_em ? 'Enviado em ' + fmtDataBR(pdf.criado_em.slice(0,10)) : ''}</div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn" style="padding:8px 12px;" onclick="abrirPdfCalculo(${pk.opcao})">Abrir</button>
          <label class="btn-ghost" style="border:1px solid var(--line);border-radius:8px;font-weight:700;cursor:pointer;">Substituir
            <input type="file" accept="application/pdf,.pdf" class="hidden" onchange="enviarPdfCalculo(${pk.opcao}, this)" />
          </label>
          <button type="button" class="remove-link" onclick="removerPdfCalculo(${pk.opcao})">Remover</button>
        </div>
      </div>`;
  }).join('');
}
async function loadCalculoProposta(propostaId){
  const aviso = document.getElementById('pdCalculoAviso');
  const [{ data: calc, error: erroCalc }, { data: pdfs, error: erroPdfs }] = await Promise.all([
    sb.from('proposta_calculo').select('*').eq('proposta_id', propostaId).maybeSingle(),
    sb.from('proposta_calculo_pdfs').select('*').eq('proposta_id', propostaId).order('opcao'),
  ]);
  _calculoDisponivel = !erroCalc && !erroPdfs;
  _calculoPdfs = pdfs || [];
  if(aviso){
    aviso.classList.toggle('hidden', _calculoDisponivel);
    if(!_calculoDisponivel) aviso.textContent = 'O cálculo e os PDFs precisam do SQL calculo-orcamento.sql rodado 1 vez no Supabase. Por enquanto você pode calcular e aplicar os valores aos pacotes, mas o cálculo e os PDFs ainda não ficam salvos.';
  }
  renderCalculoProposta(calc ? { ...calculoPadrao(), ...calc } : calculoPadrao());
}
async function salvarCalculoProposta(){
  if(!document.getElementById('pdCalculoInterno')?.innerHTML) return { error: null };
  const calc = lerCalculoProposta();
  const resultado = await sb.from('proposta_calculo')
    .upsert({ proposta_id: propostaAtualId, ...calc, atualizado_em: new Date().toISOString() }, { onConflict: 'proposta_id' });
  if(resultado && resultado.error){
    const aviso = document.getElementById('pdCalculoAviso');
    if(aviso){
      aviso.classList.remove('hidden');
      aviso.textContent = 'A proposta foi salva, mas o cálculo interno não: ' + resultado.error.message + ' — confira se o SQL calculo-orcamento.sql já foi rodado no Supabase.';
    }
  }
  return resultado;
}
function aplicarCalculoAosPacotes(){
  const calc = lerCalculoProposta();
  const resultados = PACOTES_CALCULO.map(pk => ({ ...pk, ...resultadoCalculo(calc, pk.chave), prazo: calc.prazos?.[pk.chave] }));
  if(resultados.every(r => r.horas === 0)){
    alert('Preencha as horas de pelo menos um pacote antes de aplicar.');
    return;
  }
  const resumo = resultados.map(r => `${r.nome}: ${fmtMoeda(r.total)}${r.prazo ? ` · ${r.prazo} dias úteis` : ''}`).join('\n');
  if(!confirm('Aplicar estes valores aos pacotes?\n\n' + resumo + '\n\nIsso substitui o valor e o prazo atuais de cada pacote. Os itens inclusos não mudam.')) return;

  const cards = Array.from(document.querySelectorAll('#pdPacotesEditor [data-pacote-id]'));
  let aplicados = 0;
  resultados.forEach(r => {
    const card = cards.find(c => (c.querySelector('.pk-nome')?.value || '').trim().toLowerCase() === r.nome.toLowerCase());
    if(card){
      card.querySelector('.pk-valor').value = r.total.toFixed(2).replace('.', ',');
      if(r.prazo) card.querySelector('.pk-prazo').value = r.prazo;
      aplicados++;
    }
  });
  if(aplicados === 0){
    const essencial = resultados.find(r => r.chave === 'essencial');
    document.getElementById('ppPacoteValor').value = essencial.total.toFixed(2).replace('.', ',');
  }
  alert('Valores aplicados aos pacotes. Confira em Investimento — pacotes e salve a proposta.');
}
async function enviarPdfCalculo(opcao, input){
  const file = input.files && input.files[0];
  input.value = '';
  if(!file) return;
  if(!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf'){
    alert('Esse arquivo não é PDF. Envie o PDF do cálculo gerado no outro sistema.');
    return;
  }
  if(file.size > 20 * 1024 * 1024){
    alert('Esse PDF passou de 20 MB. Tente gerar um arquivo menor no outro sistema.');
    return;
  }
  const caminho = `${propostaAtualId}/opcao-${opcao}-${Date.now()}.pdf`;
  const envio = await sb.storage.from('proposta-calculos').upload(caminho, file, { contentType: 'application/pdf' });
  if(envio.error){
    alert('Não consegui enviar o PDF: ' + envio.error.message + '\nConfira se o SQL calculo-orcamento.sql já foi rodado no Supabase.');
    return;
  }
  const anterior = (_calculoPdfs || []).find(x => Number(x.opcao) === opcao);
  const resultado = await sb.from('proposta_calculo_pdfs').upsert({
    proposta_id: propostaAtualId, opcao,
    nome_arquivo: file.name, storage_path: caminho,
    criado_em: new Date().toISOString(),
  }, { onConflict: 'proposta_id,opcao' });
  if(resultado && resultado.error){
    await sb.storage.from('proposta-calculos').remove([caminho]);
    alert('O PDF subiu, mas não consegui registrar na proposta: ' + resultado.error.message);
    return;
  }
  if(anterior?.storage_path && anterior.storage_path !== caminho){
    await sb.storage.from('proposta-calculos').remove([anterior.storage_path]);
  }
  await loadCalculoProposta(propostaAtualId);
}
async function abrirPdfCalculo(opcao){
  const pdf = (_calculoPdfs || []).find(x => Number(x.opcao) === opcao);
  if(!pdf?.storage_path) return;
  const { data, error } = await sb.storage.from('proposta-calculos').createSignedUrl(pdf.storage_path, 3600);
  if(error || !data?.signedUrl){
    alert('Não consegui abrir o PDF: ' + (error?.message || 'link não gerado'));
    return;
  }
  window.open(data.signedUrl, '_blank', 'noopener');
}
async function removerPdfCalculo(opcao){
  const pdf = (_calculoPdfs || []).find(x => Number(x.opcao) === opcao);
  if(!pdf) return;
  if(!confirm(`Remover o PDF de cálculo da Opção ${opcao}? Essa ação não pode ser desfeita.`)) return;
  const resultado = await sb.from('proposta_calculo_pdfs').delete().eq('id', pdf.id);
  if(checarErro(resultado, 'remover PDF do cálculo')) return;
  if(pdf.storage_path) await sb.storage.from('proposta-calculos').remove([pdf.storage_path]);
  await loadCalculoProposta(propostaAtualId);
}

async function uploadImagemProposta(file){
  const ext = file.name.split('.').pop();
  const nomeArquivo = `${crypto.randomUUID ? crypto.randomUUID() : Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await sb.storage.from('propostas-imagens').upload(nomeArquivo, file);
  if(error){ alert('Não consegui enviar a imagem: ' + error.message); return null; }
  const { data } = sb.storage.from('propostas-imagens').getPublicUrl(nomeArquivo);
  return data?.publicUrl || null;
}

/* ---- Lista de propostas ---- */
let destinatarioPropostaModo = 'lead';
function alternarDestinatarioProposta(modo){
  destinatarioPropostaModo = modo;
  document.getElementById('npLeadCampos').classList.toggle('hidden', modo!=='lead');
  document.getElementById('npClienteCampos').classList.toggle('hidden', modo!=='cliente');
  document.getElementById('btnDestLead').classList.toggle('on', modo==='lead');
  document.getElementById('btnDestCliente').classList.toggle('on', modo==='cliente');
}

async function loadPropostas(){
  const cont = document.getElementById('gridPropostas');
  cont.innerHTML = '<p class="muted" style="padding:16px;">Carregando...</p>';
  await preencherSelectClientes('npPropClienteId');

  const { data: propostas, error } = await sb.from('propostas')
    .select('id,tipo,status,titulo,lead_nome,pacote_valor,contra_proposta_pagamento,resposta_tipo,enviada_em,validade_dias,criado_em,clientes(nome_completo)')
    .order('criado_em', { ascending:false });

  if(error){ cont.innerHTML = '<p class="muted" style="padding:16px;">Não consegui carregar as propostas.</p>'; return; }
  if(!propostas || propostas.length===0){
    cont.innerHTML = '<p class="muted" style="padding:16px;">Nenhuma proposta criada ainda.</p>';
    return;
  }

  cont.innerHTML = `<table>
    <thead><tr><th>Proposta</th><th>Destinatário</th><th>Tipo</th><th>Valor</th><th>Status</th></tr></thead>
    <tbody>
      ${propostas.map(p => {
        const statusEx = statusExibidoProposta(p);
        const nome = p.clientes?.nome_completo || p.lead_nome || '—';
        return `<tr style="cursor:pointer;" onclick="navigate('proposta-detalhe',{propostaId:'${p.id}'})">
          <td>${esc(p.titulo)}${p.contra_proposta_pagamento ? ' <span title="Cliente sugeriu outra forma de pagamento">💬</span>' : ''}</td>
          <td>${esc(nome)}</td>
          <td>${TIPO_PROPOSTA_LABEL[p.tipo]||p.tipo}</td>
          <td>${fmtMoeda(p.pacote_valor)}</td>
          <td><span class="pill" style="color:${STATUS_PROPOSTA_COR[statusEx]};border-color:${STATUS_PROPOSTA_COR[statusEx]};">${STATUS_PROPOSTA_LABEL[statusEx]}</span></td>
        </tr>`;
      }).join('')}
    </tbody>
  </table>`;
}

async function criarProposta(e){
  e.preventDefault();
  const titulo = document.getElementById('npPropTitulo').value.trim();
  if(!titulo) return;
  const tipo = document.getElementById('npPropTipo').value;

  const eyebrowPorTipo = { completo:'Proposta de Projeto', arquitetonico:'Proposta de Projeto Arquitetônico', reforma:'Proposta de Reforma', interiores:'Proposta de Interiores', consultoria:'Proposta de Consultoria' };
  const dados = { titulo, tipo, eyebrow: eyebrowPorTipo[tipo] || 'Proposta de Projeto' };
  if(destinatarioPropostaModo === 'cliente'){
    const clienteId = document.getElementById('npPropClienteId').value;
    if(!clienteId){ alert('Escolha um cliente cadastrado, ou mude pra "Lead novo".'); return; }
    dados.cliente_id = clienteId;
  } else {
    const leadNome = document.getElementById('npPropLeadNome').value.trim();
    if(!leadNome){ alert('Informe o nome do lead.'); return; }
    dados.lead_nome = leadNome;
    dados.lead_telefone = formatarTelefoneBR(document.getElementById('npPropLeadTelefone').value) || null;
    dados.lead_email = document.getElementById('npPropLeadEmail').value.trim() || null;
  }

  const { data: cfg } = await sb.from('config_propostas').select('validade_dias_padrao').eq('id',1).maybeSingle();
  dados.validade_dias = cfg?.validade_dias_padrao || 30;

  const resultado = await sb.from('propostas').insert(dados).select('id').single();
  if(checarErro(resultado, 'criar proposta')) return;

  await clonarModelosParaProposta(resultado.data.id, tipo);
  await criarPacotesPadraoProposta(resultado.data.id);

  e.target.reset();
  alternarDestinatarioProposta('lead');
  toggleForm('formNovaProposta', false);
  navigate('proposta-detalhe', { propostaId: resultado.data.id });
}

/* ---- Detalhe / edição da proposta ---- */
let propostaAtualId = null;
let dadosPropostaAtual = null;

async function loadPropostaDetalhe(propostaId){
  propostaAtualId = propostaId;
  const [{ data: p }, { data: etapas }, { data: bonus }, pacotesRes] = await Promise.all([
    sb.from('propostas').select('*, clientes(nome_completo)').eq('id', propostaId).single(),
    sb.from('proposta_etapas').select('*, proposta_etapa_produtos(id,texto,ordem), proposta_etapa_imagens(id,url,legenda,ordem)').eq('proposta_id', propostaId).order('ordem'),
    sb.from('proposta_bonus').select('*').eq('proposta_id', propostaId).order('ordem'),
    carregarPacotesProposta(propostaId),
  ]);
  if(!p){ navigate('propostas'); return; }
  dadosPropostaAtual = p;

  const statusEx = statusExibidoProposta(p);
  document.getElementById('pdPropTitulo').textContent = p.titulo;
  document.getElementById('pdPropStatus').innerHTML = `<span class="pill" style="color:${STATUS_PROPOSTA_COR[statusEx]};border-color:${STATUS_PROPOSTA_COR[statusEx]};">${STATUS_PROPOSTA_LABEL[statusEx]}</span>`;
  document.getElementById('pdPropDestinatario').textContent = p.clientes?.nome_completo || p.lead_nome || '—';

  const link = linkPropostaPublica(p.portal_token);
  document.getElementById('pdPropLink').value = link;
  document.getElementById('pdPropAbrir').href = link;
  const botaoEnviar = document.getElementById('pdPropBotaoEnviar');
  if(p.status === 'aceita'){
    botaoEnviar.classList.add('hidden');
  } else {
    botaoEnviar.classList.remove('hidden');
    botaoEnviar.textContent = p.status==='rascunho' ? 'Marcar como enviada' : 'Renovar validade (reenviar)';
  }

  const respCont = document.getElementById('pdPropResposta');
  if(p.resposta_tipo){
    respCont.classList.remove('hidden');
    respCont.innerHTML = `<p class="label" style="margin-bottom:6px;">Resposta do cliente</p>
      <p style="font-size:13.5px;margin:0 0 4px;">${p.resposta_tipo==='aceita' ? '✓ Proposta aceita' : '💬 Cliente quer conversar antes de decidir'}${p.respondida_em ? ' — ' + fmtDataBR(p.respondida_em.slice(0,10)) : ''}</p>
      ${p.contra_proposta_pagamento ? `<p style="font-size:13px;color:var(--graphite);margin:0 0 4px;"><b>Sugestão de pagamento do cliente:</b> ${esc(p.contra_proposta_pagamento)}</p>` : ''}
      ${p.projeto_id ? `<button type="button" class="btn-ghost" style="padding:0;font-size:12.5px;text-decoration:underline;" onclick="navigate('projeto-detalhe',{projetoId:'${p.projeto_id}'})">Abrir o projeto criado ›</button>` : ''}`;
  } else {
    respCont.classList.add('hidden');
  }

  document.getElementById('ppTipo').value = p.tipo;
  document.getElementById('ppEyebrow').value = p.eyebrow || '';
  document.getElementById('ppTituloInput').value = p.titulo || '';
  document.getElementById('ppNumero').value = p.numero || '';
  document.getElementById('ppDescricao').value = p.descricao || '';
  document.getElementById('ppSobreTexto').value = p.sobre_texto || '';
  document.getElementById('ppEntregaTexto').value = p.entrega_texto || '';
  document.getElementById('ppFechamentoTexto').value = p.fechamento_texto || '';
  document.getElementById('ppPlantaLegenda').value = p.planta_legenda || '';
  document.getElementById('ppPlantaPreview').innerHTML = p.planta_url
    ? `<div class="proj-thumb" style="background-image:url('${esc(p.planta_url)}');height:110px;"></div>`
    : '<p class="muted" style="font-size:12px;">Nenhuma planta enviada ainda.</p>';
  document.getElementById('ppPacoteNome').value = p.pacote_nome || '';
  document.getElementById('ppPacoteValor').value = p.pacote_valor ? String(p.pacote_valor).replace('.',',') : '';
  // Pacotes (3): se a tabela existe, usa o editor de pacotes e esconde o pacote único;
  // se o SQL ainda não foi rodado, mostra o aviso e vale o pacote único de sempre.
  let pacotes = pacotesRes.ok ? (pacotesRes.pacotes || []) : [];
  let erroPacotes = null;
  if(pacotesRes.ok && pacotes.length === 0){
    const criado = await criarPacotesPadraoProposta(propostaId);
    if(!criado.ok) erroPacotes = criado.erro;
    const recarregado = await carregarPacotesProposta(propostaId);
    if(recarregado.ok) pacotes = recarregado.pacotes || [];
    // Se a proposta já tinha pacote único, ele vira o Essencial.
    const essencial = pacotes.find(pk => pk.nome === 'Essencial');
    if(essencial && p.pacote_nome){
      await sb.from('proposta_pacotes').update({ nome: p.pacote_nome, valor: p.pacote_valor || null, ativo: true }).eq('id', essencial.id);
      essencial.nome = p.pacote_nome; essencial.valor = p.pacote_valor; essencial.ativo = true;
    }
  }
  window._pacotesProposta = pacotesRes.ok ? pacotes : null;
  // Se os 3 pacotes não puderam ser criados/carregados, mostra o motivo e volta o pacote único, em vez de deixar o card vazio.
  const pacotesVazios = pacotesRes.ok && pacotes.length === 0;
  document.getElementById('pdPacotesAviso').classList.toggle('hidden', pacotesRes.ok && !pacotesVazios);
  if(!pacotesRes.ok) document.getElementById('pdPacotesAviso').textContent = 'Os 3 pacotes precisam do SQL proposta-pacotes.sql rodado 1 vez no Supabase — por enquanto, vale o pacote único abaixo.';
  if(pacotesVazios) document.getElementById('pdPacotesAviso').textContent = 'Não consegui criar os 3 pacotes desta proposta' + (erroPacotes && erroPacotes.message ? ' (' + erroPacotes.message + ')' : '') + ' — por enquanto, vale o pacote único abaixo. Tente recarregar a página.';
  document.getElementById('ppPacoteLegado').classList.toggle('hidden', pacotesRes.ok && !pacotesVazios);
  if(pacotesRes.ok && !pacotesVazios) renderPacotesEditor(pacotes);
  await loadCalculoProposta(propostaId);
  document.getElementById('ppInvestNota').value = p.invest_nota || '';
  const prazoTotalDias = (etapas||[]).reduce((soma, et) => soma + (et.quando_dias || 0), 0);
  document.getElementById('pdPrazoCalculado').textContent = prazoTotalDias > 0
    ? `Prazo estimado: ${textoQuandoPorDias(prazoTotalDias)} do início até a entrega final — calculado automaticamente pela soma dos dias das etapas.`
    : 'Prazo estimado: preencha os dias nas etapas abaixo pra calcular sozinho.';
  document.getElementById('ppMostrarVisitas').checked = !!p.mostrar_visitas;
  document.getElementById('ppVisitaCampos').classList.toggle('hidden', !p.mostrar_visitas);
  document.getElementById('ppVisitaNome').value = p.visita_nome || '';
  document.getElementById('ppVisitaValor').value = p.visita_valor ? String(p.visita_valor).replace('.',',') : '';
  document.getElementById('ppVisitaDescricao').value = p.visita_descricao || '';
  document.getElementById('ppEntradaPct').value = p.pgto_entrada_pct ?? '';
  document.getElementById('ppParcelasNum').value = p.pgto_parcelas ?? '';
  document.getElementById('ppParcelaMinima').value = p.pgto_parcela_minima ? String(p.pgto_parcela_minima).replace('.',',') : '';
  document.getElementById('ppRrtValor').value = p.pgto_rrt_valor ? String(p.pgto_rrt_valor).replace('.',',') : '';
  document.getElementById('ppMostrarBonus').checked = !!p.mostrar_bonus;
  document.getElementById('pdBonusCard').classList.toggle('hidden', !p.mostrar_bonus);
  document.getElementById('ppValidadeDias').value = p.validade_dias || 30;

  document.getElementById('pdEtapasLista').innerHTML = (etapas||[]).length===0
    ? '<p class="muted" style="font-size:12.5px;">Nenhuma etapa cadastrada ainda.</p>'
    : etapas.map((et,i) => `
    <div class="linha-item" style="align-items:flex-start;">
      <div class="linha-txt" style="cursor:pointer;" onclick="abrirModalEditarEtapaProposta('${et.id}')">
        <p style="font-size:13.5px;font-weight:600;">${i+1}. ${esc(et.nome)}</p>
        <span>${esc(et.quando||'sem prazo definido')}${(et.proposta_etapa_produtos||[]).length ? ' · ' + et.proposta_etapa_produtos.length + ' produto(s)' : ''}${(et.proposta_etapa_imagens||[]).length ? ' · ' + et.proposta_etapa_imagens.length + ' imagem(ns)' : ''}</span>
      </div>
      <div style="display:flex;gap:2px;flex-shrink:0;align-items:center;">
        <button type="button" class="btn-ghost" style="padding:4px 10px;border:1px solid var(--line);border-radius:8px;font-size:12px;" onclick="abrirModalEditarEtapaProposta('${et.id}')">Editar</button>
        <button type="button" class="btn-ghost" title="Mover pra cima" style="padding:4px 7px;" onclick="moverEtapaProposta('${et.id}',-1)">↑</button>
        <button type="button" class="btn-ghost" title="Mover pra baixo" style="padding:4px 7px;" onclick="moverEtapaProposta('${et.id}',1)">↓</button>
        <button type="button" class="remove-link" onclick="excluirComConfirmacao('proposta_etapas','${et.id}','essa etapa', () => loadPropostaDetalhe('${propostaId}'))">excluir</button>
      </div>
    </div>`).join('');

  document.getElementById('pdBonusLista').innerHTML = (bonus||[]).length===0
    ? '<p class="muted" style="font-size:12.5px;">Nenhum bônus cadastrado ainda.</p>'
    : bonus.map(x => `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
      <span style="flex:1;font-size:13px;">${esc(x.texto)}</span>
      <button type="button" class="remove-link" onclick="excluirComConfirmacao('proposta_bonus','${x.id}','esse bônus', () => loadPropostaDetalhe('${propostaId}'))">remover</button>
    </div>`).join('');
}

function alternarVisitaProposta(){
  document.getElementById('ppVisitaCampos').classList.toggle('hidden', !document.getElementById('ppMostrarVisitas').checked);
}
function alternarBonusProposta(){
  document.getElementById('pdBonusCard').classList.toggle('hidden', !document.getElementById('ppMostrarBonus').checked);
}

async function salvarProposta(e){
  e.preventDefault();
  const valorVisita = document.getElementById('ppVisitaValor').value.trim();
  const temPacotes = Array.isArray(window._pacotesProposta);

  // Pacote único antigo continua alimentando a lista de propostas; quando os
  // 3 pacotes existem, ele passa a refletir o primeiro pacote ligado (o Essencial).
  let pacoteNome = document.getElementById('ppPacoteNome').value.trim() || 'Pacote';
  let pacoteValor = document.getElementById('ppPacoteValor').value.trim();
  if(temPacotes){
    const cards = Array.from(document.querySelectorAll('#pdPacotesEditor [data-pacote-id]'));
    const ativo = cards.find(c => c.querySelector('.pk-ativo').checked);
    const primeiro = ativo || cards[0];
    if(primeiro){
      pacoteNome = primeiro.querySelector('.pk-nome').value.trim() || 'Pacote';
      pacoteValor = primeiro.querySelector('.pk-valor').value.trim();
    }
  }

  const campos = {
    tipo: document.getElementById('ppTipo').value,
    eyebrow: document.getElementById('ppEyebrow').value.trim() || 'Proposta de Projeto',
    titulo: document.getElementById('ppTituloInput').value.trim(),
    descricao: document.getElementById('ppDescricao').value.trim() || null,
    planta_legenda: document.getElementById('ppPlantaLegenda').value.trim() || null,
    pacote_nome: pacoteNome,
    pacote_valor: pacoteValor ? (parseValorBR(pacoteValor) || 0) : 0,
    invest_nota: document.getElementById('ppInvestNota').value.trim() || null,
    mostrar_visitas: document.getElementById('ppMostrarVisitas').checked,
    visita_nome: document.getElementById('ppVisitaNome').value.trim() || null,
    visita_valor: valorVisita ? (parseValorBR(valorVisita) || null) : null,
    visita_descricao: document.getElementById('ppVisitaDescricao').value.trim() || null,
    mostrar_bonus: document.getElementById('ppMostrarBonus').checked,
    validade_dias: Number(document.getElementById('ppValidadeDias').value) || 30,
  };
  // Campos novos do redesign (precisam do SQL proposta-pacotes.sql); sem eles,
  // salva só os campos antigos, como o sistema já faz em outros módulos.
  const camposNovos = {
    numero: document.getElementById('ppNumero').value.trim() || null,
    sobre_texto: document.getElementById('ppSobreTexto').value.trim() || null,
    entrega_texto: document.getElementById('ppEntregaTexto').value.trim() || null,
    fechamento_texto: document.getElementById('ppFechamentoTexto').value.trim() || null,
    pgto_entrada_pct: document.getElementById('ppEntradaPct').value.trim() ? Number(document.getElementById('ppEntradaPct').value) : null,
    pgto_parcelas: document.getElementById('ppParcelasNum').value.trim() ? Number(document.getElementById('ppParcelasNum').value) : null,
    pgto_parcela_minima: document.getElementById('ppParcelaMinima').value.trim() ? (parseValorBR(document.getElementById('ppParcelaMinima').value) || null) : null,
    pgto_rrt_valor: document.getElementById('ppRrtValor').value.trim() ? (parseValorBR(document.getElementById('ppRrtValor').value) || null) : null,
  };
  let resultado = await sb.from('propostas').update({ ...campos, ...camposNovos }).eq('id', propostaAtualId);
  if(resultado && resultado.error && erroColunaAusenteConteudo(resultado.error)){
    resultado = await sb.from('propostas').update(campos).eq('id', propostaAtualId);
  }
  if(checarErro(resultado, 'salvar proposta')) return;

  if(temPacotes){
    const resPacotes = await salvarPacotesProposta();
    if(resPacotes && resPacotes.error){ checarErro(resPacotes, 'salvar pacotes'); return; }
  }
  await salvarCalculoProposta();

  const arquivoPlanta = document.getElementById('ppPlantaArquivo').files[0];
  if(arquivoPlanta){
    const url = await uploadImagemProposta(arquivoPlanta);
    if(url) await sb.from('propostas').update({ planta_url: url }).eq('id', propostaAtualId);
  }

  const aviso = document.getElementById('pdPropSalvo');
  aviso.textContent = 'Salvo!';
  setTimeout(() => { aviso.textContent = ''; }, 2500);
  loadPropostaDetalhe(propostaAtualId);
}

async function enviarOuRenovarProposta(){
  const resultado = await sb.from('propostas').update({
    status: 'enviada', enviada_em: new Date().toISOString(), visto_em: null,
  }).eq('id', propostaAtualId);
  if(checarErro(resultado, 'marcar proposta como enviada')) return;
  loadPropostaDetalhe(propostaAtualId);
}

async function excluirPropostaAtual(){
  await excluirComConfirmacao('propostas', propostaAtualId, 'essa proposta', () => navigate('propostas'));
}

/* ---- Etapas da proposta ---- */
async function adicionarEtapaProposta(){
  const nome = document.getElementById('npEtapaNome').value.trim();
  if(!nome) return;
  const dias = document.getElementById('npEtapaDias').value.trim();
  const { data: existentes } = await sb.from('proposta_etapas').select('ordem').eq('proposta_id', propostaAtualId).order('ordem',{ascending:false}).limit(1);
  const proximaOrdem = existentes && existentes[0] ? existentes[0].ordem + 1 : 0;
  const resultado = await sb.from('proposta_etapas').insert({
    proposta_id: propostaAtualId,
    nome,
    quando_dias: dias ? Number(dias) : null,
    quando: textoQuandoPorDias(dias),
    ordem: proximaOrdem,
  });
  if(checarErro(resultado, 'adicionar etapa')) return;
  document.getElementById('npEtapaNome').value = '';
  document.getElementById('npEtapaDias').value = '';
  loadPropostaDetalhe(propostaAtualId);
}

async function moverEtapaProposta(etapaId, direcao){
  const { data: etapas } = await sb.from('proposta_etapas').select('id,ordem').eq('proposta_id', propostaAtualId).order('ordem');
  if(!etapas) return;
  const i = etapas.findIndex(e => e.id === etapaId);
  const j = i + direcao;
  if(i<0 || j<0 || j>=etapas.length) return;
  await sb.from('proposta_etapas').update({ ordem: etapas[j].ordem }).eq('id', etapas[i].id);
  await sb.from('proposta_etapas').update({ ordem: etapas[i].ordem }).eq('id', etapas[j].id);
  loadPropostaDetalhe(propostaAtualId);
}

async function abrirModalEditarEtapaProposta(etapaId){
  const { data: etapa } = await sb.from('proposta_etapas').select('*, proposta_etapa_produtos(id,texto,ordem), proposta_etapa_imagens(id,url,legenda,ordem)').eq('id', etapaId).single();
  if(!etapa) return;
  const produtosTexto = (etapa.proposta_etapa_produtos||[]).slice().sort((a,b)=>a.ordem-b.ordem).map(p=>p.texto).join('\n');
  const imagens = (etapa.proposta_etapa_imagens||[]).slice().sort((a,b)=>a.ordem-b.ordem);

  abrirModal(`
    <p class="label" style="margin-bottom:14px;">Editar etapa</p>
    <form onsubmit="salvarEdicaoEtapaProposta(event,'${etapaId}')">
      <div style="display:flex;gap:8px;margin-bottom:6px;">
        <input id="edEtNome" required value="${esc(etapa.nome)}" placeholder="Nome da etapa" style="flex:2;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" />
        <input id="edEtDias" type="number" min="0" value="${etapa.quando_dias ?? ''}" placeholder="Dias úteis" title="Dias úteis (0 = início imediato)" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" oninput="document.getElementById('edEtDiasPreview').textContent = textoQuandoPorDias(this.value)" />
      </div>
      <p class="muted" style="font-size:11px;margin:0 0 10px;">Prazo mostrado pro cliente: <b id="edEtDiasPreview">${esc(textoQuandoPorDias(etapa.quando_dias))}</b> — muda sozinho conforme os dias.</p>
      <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Texto do "saber mais"</label>
      <textarea id="edEtParagrafo" rows="3" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:4px 0 10px;font-family:inherit;">${esc(etapa.paragrafo||'')}</textarea>
      <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Produtos apresentados (um por linha)</label>
      <textarea id="edEtProdutos" rows="3" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:4px 0 10px;font-family:inherit;">${esc(produtosTexto)}</textarea>
      <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Aviso / observação (opcional)</label>
      <textarea id="edEtNota" rows="2" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:4px 0 14px;font-family:inherit;">${esc(etapa.nota||'')}</textarea>

      <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Imagens de referência</label>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 8px;">
        ${imagens.map(im => `
          <div style="position:relative;width:70px;height:70px;">
            <div class="proj-thumb" style="width:70px;height:70px;background-image:url('${esc(im.url)}');margin:0;"></div>
            <button type="button" onclick="removerImagemEtapaProposta('${im.id}','${etapaId}')" style="position:absolute;top:-6px;right:-6px;background:var(--alert);color:#fff;border:none;border-radius:50%;width:18px;height:18px;font-size:11px;cursor:pointer;line-height:1;">×</button>
          </div>`).join('')}
      </div>
      <input id="edEtImagens" type="file" accept="image/*" multiple style="margin-bottom:14px;" />

      <div class="form-actions">
        <button type="submit" class="btn">Salvar etapa</button>
        <button type="button" class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
      </div>
    </form>
  `);
}

async function salvarEdicaoEtapaProposta(e, etapaId){
  e.preventDefault();
  const dias = document.getElementById('edEtDias').value.trim();
  const resultado = await sb.from('proposta_etapas').update({
    nome: document.getElementById('edEtNome').value.trim(),
    quando_dias: dias ? Number(dias) : null,
    quando: textoQuandoPorDias(dias),
    paragrafo: document.getElementById('edEtParagrafo').value.trim() || null,
    nota: document.getElementById('edEtNota').value.trim() || null,
  }).eq('id', etapaId);
  if(checarErro(resultado, 'salvar etapa')) return;

  const produtosLinhas = document.getElementById('edEtProdutos').value.split('\n').map(l=>l.trim()).filter(Boolean);
  await sb.from('proposta_etapa_produtos').delete().eq('etapa_id', etapaId);
  if(produtosLinhas.length > 0){
    await sb.from('proposta_etapa_produtos').insert(produtosLinhas.map((texto,i) => ({ etapa_id: etapaId, texto, ordem:i })));
  }

  const arquivos = Array.from(document.getElementById('edEtImagens').files || []);
  if(arquivos.length > 0){
    const urls = await Promise.all(arquivos.map(uploadImagemProposta));
    const validas = urls.filter(Boolean);
    if(validas.length > 0){
      const { data: existentes } = await sb.from('proposta_etapa_imagens').select('ordem').eq('etapa_id', etapaId).order('ordem',{ascending:false}).limit(1);
      let ordem = existentes && existentes[0] ? existentes[0].ordem + 1 : 0;
      await sb.from('proposta_etapa_imagens').insert(validas.map(url => ({ etapa_id: etapaId, url, ordem: ordem++ })));
    }
  }

  fecharModalEditar();
  loadPropostaDetalhe(propostaAtualId);
}

async function removerImagemEtapaProposta(imagemId, etapaId){
  if(!confirm('Remover essa imagem?')) return;
  await sb.from('proposta_etapa_imagens').delete().eq('id', imagemId);
  abrirModalEditarEtapaProposta(etapaId);
}

/* ---- Bônus (lista simples) ---- */
async function adicionarBonusProposta(){
  const texto = document.getElementById('npBonusTexto').value.trim();
  if(!texto) return;
  const { data: existentes } = await sb.from('proposta_bonus').select('ordem').eq('proposta_id', propostaAtualId).order('ordem',{ascending:false}).limit(1);
  const proximaOrdem = existentes && existentes[0] ? existentes[0].ordem + 1 : 0;
  const resultado = await sb.from('proposta_bonus').insert({ proposta_id: propostaAtualId, texto, ordem: proximaOrdem });
  if(checarErro(resultado, 'adicionar bônus')) return;
  document.getElementById('npBonusTexto').value = '';
  loadPropostaDetalhe(propostaAtualId);
}

/* ---- Configurações fixas da Proposta Comercial ---- */
async function loadConfigPropostas(){
  const [{ data: cfg }, { data: galeria }] = await Promise.all([
    sb.from('config_propostas').select('*').eq('id',1).maybeSingle(),
    sb.from('proposta_galeria').select('*').order('ordem'),
  ]);
  const c = cfg || {};
  document.getElementById('cfPropSobreTexto').value = c.sobre_texto || '';
  document.getElementById('cfPropRrt').value = c.rrt_padrao_texto || '';
  document.getElementById('cfPropEntrega').value = c.entrega_texto || '';
  document.getElementById('cfPropFechamento').value = c.fechamento_texto || '';
  document.getElementById('cfPropValidade').value = c.validade_dias_padrao || 30;

  [1,2,3].forEach(n => {
    const url = c['foto_equipe_'+n+'_url'];
    const el = document.getElementById('cfPropFotoEquipe'+n);
    el.innerHTML = url
      ? `<div class="proj-thumb" style="background-image:url('${esc(url)}');height:70px;margin:0;"></div>`
      : '<p class="muted" style="font-size:11px;margin:0;">Sem foto</p>';
  });

  document.getElementById('cfPropGaleria').innerHTML = (galeria||[]).length===0
    ? '<p class="muted" style="font-size:12px;">Nenhuma foto na galeria ainda.</p>'
    : galeria.map(g => `
    <div style="position:relative;width:80px;height:80px;">
      <div class="proj-thumb" style="width:80px;height:80px;background-image:url('${esc(g.url)}');margin:0;"></div>
      <button type="button" onclick="removerGaleriaProposta('${g.id}')" style="position:absolute;top:-6px;right:-6px;background:var(--alert);color:#fff;border:none;border-radius:50%;width:18px;height:18px;font-size:11px;cursor:pointer;line-height:1;">×</button>
    </div>`).join('');
}

async function salvarConfigPropostas(e){
  e.preventDefault();
  const resultado = await sb.from('config_propostas').update({
    sobre_texto: document.getElementById('cfPropSobreTexto').value.trim() || null,
    rrt_padrao_texto: document.getElementById('cfPropRrt').value.trim() || null,
    entrega_texto: document.getElementById('cfPropEntrega').value.trim() || null,
    fechamento_texto: document.getElementById('cfPropFechamento').value.trim() || null,
    validade_dias_padrao: Number(document.getElementById('cfPropValidade').value) || 30,
  }).eq('id', 1);
  if(checarErro(resultado, 'salvar configurações da proposta')) return;

  const aviso = document.getElementById('configPropSalvo');
  aviso.textContent = 'Salvo!';
  setTimeout(() => { aviso.textContent = ''; }, 2500);
}

async function uploadFotoEquipeProposta(n, input){
  const file = input.files[0];
  if(!file) return;
  const url = await uploadImagemProposta(file);
  if(!url) return;
  const campo = 'foto_equipe_'+n+'_url';
  await sb.from('config_propostas').update({ [campo]: url }).eq('id', 1);
  loadConfigPropostas();
}

async function uploadGaleriaProposta(input){
  const arquivos = Array.from(input.files || []);
  if(arquivos.length === 0) return;
  const urls = await Promise.all(arquivos.map(uploadImagemProposta));
  const validas = urls.filter(Boolean);
  if(validas.length === 0) return;
  const { data: existentes } = await sb.from('proposta_galeria').select('ordem').order('ordem',{ascending:false}).limit(1);
  let ordem = existentes && existentes[0] ? existentes[0].ordem + 1 : 0;
  await sb.from('proposta_galeria').insert(validas.map(url => ({ url, ordem: ordem++ })));
  input.value = '';
  loadConfigPropostas();
}

async function removerGaleriaProposta(id){
  if(!confirm('Remover essa foto da galeria?')) return;
  await sb.from('proposta_galeria').delete().eq('id', id);
  loadConfigPropostas();
}

/* ---- Modelos de etapa por tipo (Configurações) ---- */
window._modeloTipoAtual = window._modeloTipoAtual || 'completo';

function trocarTipoModeloProposta(tipo){
  window._modeloTipoAtual = tipo;
  loadModelosEtapasProposta();
}

async function loadModelosEtapasProposta(){
  const tipo = window._modeloTipoAtual || 'completo';
  document.getElementById('btnModeloTipoCompleto').classList.toggle('on', tipo==='completo');
  document.getElementById('btnModeloTipoConsultoria').classList.toggle('on', tipo==='consultoria');
  const { data: etapas } = await sb.from('proposta_modelo_etapas')
    .select('*, proposta_modelo_etapa_produtos(id)')
    .eq('tipo', tipo).order('ordem');
  document.getElementById('cfModeloEtapasLista').innerHTML = (etapas||[]).length===0
    ? '<p class="muted" style="font-size:12.5px;">Nenhuma etapa padrão cadastrada ainda pra esse tipo.</p>'
    : etapas.map((et,i) => `
    <div class="linha-item" style="align-items:flex-start;">
      <div class="linha-txt" style="cursor:pointer;" onclick="abrirModalEditarModeloEtapa('${et.id}')">
        <p style="font-size:13.5px;font-weight:600;">${i+1}. ${esc(et.nome)}</p>
        <span>${esc(textoQuandoPorDias(et.quando_dias))}${(et.proposta_modelo_etapa_produtos||[]).length ? ' · ' + et.proposta_modelo_etapa_produtos.length + ' produto(s)' : ''}</span>
      </div>
      <div style="display:flex;gap:2px;flex-shrink:0;">
        <button type="button" class="btn-ghost" title="Mover pra cima" style="padding:4px 7px;" onclick="moverModeloEtapa('${et.id}',-1)">↑</button>
        <button type="button" class="btn-ghost" title="Mover pra baixo" style="padding:4px 7px;" onclick="moverModeloEtapa('${et.id}',1)">↓</button>
        <button type="button" class="remove-link" onclick="excluirComConfirmacao('proposta_modelo_etapas','${et.id}','essa etapa padrão', loadModelosEtapasProposta)">excluir</button>
      </div>
    </div>`).join('');
}

async function adicionarModeloEtapa(){
  const nome = document.getElementById('cfModeloEtapaNome').value.trim();
  if(!nome) return;
  const tipo = window._modeloTipoAtual || 'completo';
  const dias = document.getElementById('cfModeloEtapaDias').value.trim();
  const { data: existentes } = await sb.from('proposta_modelo_etapas').select('ordem').eq('tipo', tipo).order('ordem',{ascending:false}).limit(1);
  const proximaOrdem = existentes && existentes[0] ? existentes[0].ordem + 1 : 0;
  const resultado = await sb.from('proposta_modelo_etapas').insert({
    tipo, nome, quando_dias: dias ? Number(dias) : null, ordem: proximaOrdem,
  });
  if(checarErro(resultado, 'adicionar etapa padrão')) return;
  document.getElementById('cfModeloEtapaNome').value = '';
  document.getElementById('cfModeloEtapaDias').value = '';
  loadModelosEtapasProposta();
}

async function moverModeloEtapa(etapaId, direcao){
  const tipo = window._modeloTipoAtual || 'completo';
  const { data: etapas } = await sb.from('proposta_modelo_etapas').select('id,ordem').eq('tipo', tipo).order('ordem');
  if(!etapas) return;
  const i = etapas.findIndex(e => e.id === etapaId);
  const j = i + direcao;
  if(i<0 || j<0 || j>=etapas.length) return;
  await sb.from('proposta_modelo_etapas').update({ ordem: etapas[j].ordem }).eq('id', etapas[i].id);
  await sb.from('proposta_modelo_etapas').update({ ordem: etapas[i].ordem }).eq('id', etapas[j].id);
  loadModelosEtapasProposta();
}

async function abrirModalEditarModeloEtapa(etapaId){
  const { data: etapa } = await sb.from('proposta_modelo_etapas').select('*, proposta_modelo_etapa_produtos(id,texto,ordem)').eq('id', etapaId).single();
  if(!etapa) return;
  const produtosTexto = (etapa.proposta_modelo_etapa_produtos||[]).slice().sort((a,b)=>a.ordem-b.ordem).map(p=>p.texto).join('\n');

  abrirModal(`
    <p class="label" style="margin-bottom:14px;">Editar etapa padrão</p>
    <form onsubmit="salvarEdicaoModeloEtapa(event,'${etapaId}')">
      <div style="display:flex;gap:8px;margin-bottom:6px;">
        <input id="edMEtNome" required value="${esc(etapa.nome)}" placeholder="Nome da etapa" style="flex:2;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" />
        <input id="edMEtDias" type="number" min="0" value="${etapa.quando_dias ?? ''}" placeholder="Dias úteis" title="Dias úteis (0 = início imediato)" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;" oninput="document.getElementById('edMEtDiasPreview').textContent = textoQuandoPorDias(this.value)" />
      </div>
      <p class="muted" style="font-size:11px;margin:0 0 10px;">Prazo mostrado pro cliente: <b id="edMEtDiasPreview">${esc(textoQuandoPorDias(etapa.quando_dias))}</b> — muda sozinho conforme os dias.</p>
      <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Texto do "saber mais"</label>
      <textarea id="edMEtParagrafo" rows="3" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:4px 0 10px;font-family:inherit;">${esc(etapa.paragrafo||'')}</textarea>
      <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Produtos apresentados (um por linha)</label>
      <textarea id="edMEtProdutos" rows="3" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:4px 0 10px;font-family:inherit;">${esc(produtosTexto)}</textarea>
      <label class="mono" style="font-size:11px;text-transform:uppercase;color:var(--graphite);">Aviso / observação (opcional)</label>
      <textarea id="edMEtNota" rows="2" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:4px 0 14px;font-family:inherit;">${esc(etapa.nota||'')}</textarea>

      <div class="form-actions">
        <button type="submit" class="btn">Salvar etapa padrão</button>
        <button type="button" class="btn-ghost" onclick="fecharModalEditar()">Cancelar</button>
      </div>
    </form>
  `);
}

async function salvarEdicaoModeloEtapa(e, etapaId){
  e.preventDefault();
  const dias = document.getElementById('edMEtDias').value.trim();
  const resultado = await sb.from('proposta_modelo_etapas').update({
    nome: document.getElementById('edMEtNome').value.trim(),
    quando_dias: dias ? Number(dias) : null,
    paragrafo: document.getElementById('edMEtParagrafo').value.trim() || null,
    nota: document.getElementById('edMEtNota').value.trim() || null,
  }).eq('id', etapaId);
  if(checarErro(resultado, 'salvar etapa padrão')) return;

  const produtosLinhas = document.getElementById('edMEtProdutos').value.split('\n').map(l=>l.trim()).filter(Boolean);
  await sb.from('proposta_modelo_etapa_produtos').delete().eq('modelo_etapa_id', etapaId);
  if(produtosLinhas.length > 0){
    await sb.from('proposta_modelo_etapa_produtos').insert(produtosLinhas.map((texto,i) => ({ modelo_etapa_id: etapaId, texto, ordem:i })));
  }

  fecharModalEditar();
  loadModelosEtapasProposta();
}

/* ---- Bônus padrão (Configurações) ---- */
async function loadModelosBonusProposta(){
  const { data: bonus } = await sb.from('proposta_modelo_bonus').select('*').order('ordem');
  document.getElementById('cfModeloBonusLista').innerHTML = (bonus||[]).length===0
    ? '<p class="muted" style="font-size:12.5px;">Nenhum bônus padrão cadastrado ainda.</p>'
    : bonus.map(x => `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
      <span style="flex:1;font-size:13px;">${esc(x.texto)}</span>
      <button type="button" class="remove-link" onclick="excluirComConfirmacao('proposta_modelo_bonus','${x.id}','esse bônus padrão', loadModelosBonusProposta)">remover</button>
    </div>`).join('');
}

async function adicionarModeloBonus(){
  const texto = document.getElementById('cfModeloBonusTexto').value.trim();
  if(!texto) return;
  const { data: existentes } = await sb.from('proposta_modelo_bonus').select('ordem').order('ordem',{ascending:false}).limit(1);
  const proximaOrdem = existentes && existentes[0] ? existentes[0].ordem + 1 : 0;
  const resultado = await sb.from('proposta_modelo_bonus').insert({ texto, ordem: proximaOrdem });
  if(checarErro(resultado, 'adicionar bônus padrão')) return;
  document.getElementById('cfModeloBonusTexto').value = '';
  loadModelosBonusProposta();
}

/* ================= DIVISÃO FINANCEIRA ENTRE SÓCIAS ================= */
async function loadSocios(){
  const { data: socios } = await sb.from('socios').select('*').order('ordem');
  document.getElementById('cfSociosLista').innerHTML = (socios||[]).length===0
    ? '<p class="muted" style="font-size:12.5px;">Nenhuma sócia cadastrada ainda.</p>'
    : (socios||[]).map(s => `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;" data-socio-id="${s.id}">
      <input data-campo="nome" value="${esc(s.nome)}" style="flex:2;" />
      <div style="flex:1;display:flex;align-items:center;gap:4px;">
        <input data-campo="percentual" type="number" min="0" max="100" step="0.01" value="${s.percentual}" style="width:100%;" />
        <span class="muted" style="font-size:13px;">%</span>
      </div>
    </div>`).join('');
  document.getElementById('cfSociosSalvo').textContent = '';
}

async function salvarSocios(){
  const linhas = Array.from(document.querySelectorAll('#cfSociosLista [data-socio-id]'));
  if(linhas.length===0) return;

  const atualizacoes = linhas.map(linha => ({
    id: linha.dataset.socioId,
    nome: linha.querySelector('[data-campo="nome"]').value.trim() || 'Sócia',
    percentual: Number(linha.querySelector('[data-campo="percentual"]').value) || 0,
  }));

  const somaPercentuais = atualizacoes.reduce((s,a) => s + a.percentual, 0);
  if(Math.round(somaPercentuais) !== 100){
    const seguir = confirm(`Os percentuais somam ${somaPercentuais}% (não 100%). Salvar assim mesmo?`);
    if(!seguir) return;
  }

  for(const a of atualizacoes){
    const resultado = await sb.from('socios').update({ nome: a.nome, percentual: a.percentual }).eq('id', a.id);
    if(checarErro(resultado, 'salvar divisão entre sócias')) return;
  }
  document.getElementById('cfSociosSalvo').textContent = 'Salvo!';
  setTimeout(() => { const el = document.getElementById('cfSociosSalvo'); if(el) el.textContent=''; }, 2500);
}

/* ================= CHECKLIST DE CONFERÊNCIA (modelo) ================= */
async function loadChecklistConferenciaModelo(){
  const { data: itens } = await sb.from('checklist_modelo_itens').select('*').order('ordem');
  document.getElementById('cfChecklistConferenciaLista').innerHTML = (itens||[]).length===0
    ? '<p class="muted" style="font-size:12.5px;">Nenhum item cadastrado ainda.</p>'
    : itens.map(x => `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
      <span style="flex:1;font-size:13px;">${esc(x.titulo)}</span>
      <button type="button" class="remove-link" onclick="excluirComConfirmacao('checklist_modelo_itens','${x.id}','esse item do checklist de conferência', loadChecklistConferenciaModelo)">remover</button>
    </div>`).join('');
}

async function adicionarChecklistConferenciaItem(){
  const titulo = document.getElementById('cfChecklistConferenciaTexto').value.trim();
  if(!titulo) return;
  const { data: existentes } = await sb.from('checklist_modelo_itens').select('ordem').order('ordem',{ascending:false}).limit(1);
  const proximaOrdem = existentes && existentes[0] ? existentes[0].ordem + 1 : 0;
  const resultado = await sb.from('checklist_modelo_itens').insert({ titulo, ordem: proximaOrdem });
  if(checarErro(resultado, 'adicionar item ao checklist de conferência')) return;
  document.getElementById('cfChecklistConferenciaTexto').value = '';
  loadChecklistConferenciaModelo();
}
