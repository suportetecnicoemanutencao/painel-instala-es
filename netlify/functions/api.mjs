// API do painel (/api/*). Leitura dos pedidos é direta no Supabase (RLS); gravações passam por aqui.
import { processarNegocio, sincronizar, aplicarStatusOS, finalizar, hist, fmtData, agora, bitrix, infra, db, silencioso } from '../lib/core.mjs';

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });
const erro = (m, s = 400) => json({ erro: m }, s);
const NOMES = { aguardando: 'Aguardando agendamento', agendado: 'Agendado', em_execucao: 'Em execução', finalizado: 'Finalizado', cancelado: 'Cancelado' };

async function usuario(req) {
  const tk = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!tk) return { erro: 'Faça login' };
  if (process.env.DB_MEMORY === '1' && tk === 'teste') return { id: 't', nome: 'Teste', admin: true, email: 'teste@local' };
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return { erro: 'SUPABASE_SERVICE_ROLE_KEY não configurada no Netlify' };
  const { data, error } = await db.sb().auth.getUser(tk);
  if (error || !data?.user) return { erro: 'Sessão inválida — confira SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY no Netlify' };
  const { data: p, error: e2 } = await db.sb().from('perfis').select('nome,admin,ativo').eq('id', data.user.id).maybeSingle();
  if (e2) return { erro: 'Erro ao ler perfis: ' + e2.message };
  if (!p) return { erro: `${data.user.email} não tem perfil no painel (tabela perfis)` };
  if (!p.ativo) return { erro: 'Usuário desativado no painel' };
  return { id: data.user.id, email: data.user.email, nome: p.nome, admin: p.admin };
}

export default async (req) => {
  const url = new URL(req.url);
  const partes = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const m = req.method;
  const body = ['POST', 'PATCH', 'PUT'].includes(m) ? await req.json().catch(() => ({})) : {};

  try {
    // Público: config do front (a anon key do Supabase é pública por natureza; a segurança está no RLS)
    if (partes[0] === 'config') return json({
      supabaseUrl: process.env.SUPABASE_URL, supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
      portal: process.env.BITRIX_PORTAL || '', apiInfraspeak: !!process.env.INFRASPEAK_TOKEN
    });

    const u = await usuario(req);
    if (u.erro) return erro(u.erro, 401);

    if (partes[0] === 'me') return json(u);

    // ---------- instalações ----------
    if (partes[0] === 'instalacoes' && partes[1]) {
      const inst = await db.obter(partes[1]);
      if (!inst) return erro('Pedido não encontrado', 404);
      const acao = partes[2];

      if (acao === 'agendar' && m === 'PATCH') {
        const { data, hora, tecnico, contatoLocal, telefoneLocal, endereco, obs } = body;
        if (!data) return erro('Informe a data');
        const reag = !!inst.agendamento?.data;
        inst.agendamento = { data, hora, tecnico, contatoLocal, telefoneLocal, obs, por: u.nome, em: agora() };
        if (endereco !== undefined) inst.endereco = endereco;
        if (['aguardando', 'agendado'].includes(inst.status)) inst.status = 'agendado';
        hist(inst, u.nome, `${reag ? 'Reagendado' : 'Agendado'} para ${fmtData(data)}${hora ? ' às ' + hora : ''}${tecnico ? ' • Técnico: ' + tecnico : ''}`);
        await db.salvar(inst);
        await silencioso(bitrix.comentar(inst.dealId, `📅 [b]Instalação ${reag ? 'reagendada' : 'agendada'}[/b]: ${fmtData(data)}${hora ? ' às ' + hora : ''}` +
          `${tecnico ? '\nTécnico: ' + tecnico : ''}${contatoLocal ? '\nContato no local: ' + contatoLocal + (telefoneLocal ? ' ' + telefoneLocal : '') : ''}` +
          `${obs ? '\nObs.: ' + obs : ''}\nPor: ${u.nome}`));
        return json(inst);
      }

      if (acao === 'os' && m === 'PATCH') {
        const numero = String(body.numero || '').trim().replace(/^#/, '');
        if (!numero) return erro('Informe o número da O.S.');
        const dup = (await db.porOS([numero])).find(i => i.dealId !== inst.dealId);
        if (dup) return erro(`O.S. ${numero} já está vinculada ao ${dup.titulo}`, 409);
        inst.os = { ...inst.os, numero, vinculadaEm: agora(), vinculadaPor: u.nome };
        hist(inst, u.nome, `O.S. Infraspeak nº ${numero} vinculada`);
        await db.salvar(inst);
        await silencioso(bitrix.comentar(inst.dealId, `🧾 O.S. Infraspeak nº ${numero} aberta para a instalação.`));
        return json(inst);
      }

      if (acao === 'verificar-os' && m === 'POST') {
        if (!inst.os?.numero) return erro('Vincule uma O.S. primeiro');
        try { await aplicarStatusOS(await infra.consultarOS(inst.os.numero), 'Consulta API Infraspeak'); }
        catch (e) { return erro(e.message, 502); }
        return json(await db.obter(inst.dealId));
      }

      if (acao === 'status' && m === 'PATCH') {
        const { status, motivo } = body;
        if (!NOMES[status]) return erro('Status inválido');
        if (status === 'finalizado') await finalizar(inst, u.nome + ' (manual)');
        else { inst.status = status; hist(inst, u.nome, `Status → ${NOMES[status]}${motivo ? ': ' + motivo : ''}`); await db.salvar(inst); }
        return json(inst);
      }

      if (acao === 'nota' && m === 'POST') {
        if (!String(body.texto || '').trim()) return erro('Nota vazia');
        hist(inst, u.nome, '📝 ' + body.texto.trim()); await db.salvar(inst);
        return json(inst);
      }
      return erro('Rota não encontrada', 404);
    }

    if (partes[0] === 'sincronizar' && m === 'POST') return json(await sincronizar('Sincronização manual', 20000, 30));

    if (partes[0] === 'importar' && partes[1] && m === 'POST') {
      const r = await processarNegocio(partes[1].replace(/\D/g, ''), `Importado por ${u.nome}`, true);
      return r.ignorado ? erro('Não importado: ' + r.ignorado, 422) : json(r);
    }

    // ---------- admin ----------
    if (['usuarios', 'logs'].includes(partes[0]) && !u.admin) return erro('Somente administrador', 403);

    if (partes[0] === 'logs') return json(await db.logs(100));

    if (partes[0] === 'usuarios') {
      const adm = db.sb().auth.admin;
      if (m === 'GET') {
        const [{ data: perfis }, { data: lista }] = await Promise.all([
          db.sb().from('perfis').select('id,nome,admin,ativo').order('nome'), adm.listUsers({ perPage: 1000 })]);
        const emails = Object.fromEntries((lista?.users || []).map(x => [x.id, x.email]));
        return json((perfis || []).map(p => ({ ...p, email: emails[p.id] || '' })));
      }
      if (m === 'POST') {
        const { email, senha, nome, admin } = body;
        if (!email || !senha || String(senha).length < 6) return erro('Informe e-mail e senha (mín. 6 caracteres)');
        const { data, error } = await adm.createUser({ email, password: senha, email_confirm: true });
        if (error) return erro(error.message);
        const { error: e2 } = await db.sb().from('perfis').insert({ id: data.user.id, nome: nome || email, admin: !!admin });
        if (e2) return erro(e2.message);
        return json({ ok: true });
      }
      if (m === 'DELETE' && partes[1]) {
        if (partes[1] === u.id) return erro('Não é possível remover a si mesmo');
        const { error } = await adm.deleteUser(partes[1]);
        return error ? erro(error.message) : json({ ok: true });
      }
    }
    return erro('Rota não encontrada', 404);
  } catch (e) {
    await db.log('erro', `API ${url.pathname}: ${e.message}`);
    return erro(e.message, 500);
  }
};

export const config = { path: '/api/*' };
