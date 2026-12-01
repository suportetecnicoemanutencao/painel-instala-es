// Detecta "instalação" em comentários de pedido do Bitrix e extrai dados úteis.
function limpar(txt = '') {
  return String(txt)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[\/?(b|i|u|s|color|size|font|url|p|quote|code|list|\*)[^\]]*\]/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ');
}

function paraNumero(v) {
  if (!v) return 0;
  const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

function detectarInstalacao(texto) {
  const t = limpar(texto);
  const valor = t.match(/instala[çc][ãa]o\s*:?\s*R\$\s*([\d.]+(?:,\d{1,2})?)/i);
  const inclusa = /instala[çc][ãa]o\s+(?:j[áa]\s+)?inclu(?:sa|[íi]da)/i.test(t);
  const valorNum = valor ? paraNumero(valor[1]) : 0;
  if (!(valorNum > 0 || inclusa)) return null;

  const pega = (re) => (t.match(re) || [])[1]?.trim() || '';
  const itens = t.split('\n').map(l => l.trim()).filter(l => /^[-•*]\s+/.test(l)).map(l => l.replace(/^[-•*]\s+/, ''));
  return {
    valorInstalacao: valorNum,
    inclusa: inclusa && !valorNum,
    vendedor: pega(/vendedor(?:\/representante)?\s*:\s*([^\n]+)/i),
    indicador: pega(/indicador\s*:\s*([^\n]+)/i),
    itens,
    texto: t.trim()
  };
}

export { detectarInstalacao, limpar };
