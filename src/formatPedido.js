function clean(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function money(value) {
  const number = Number(value || 0);
  const fixed = number.toFixed(2).replace('.', ',');
  return `R$ ${fixed}`;
}

function line(width = 32) {
  return '-'.repeat(width);
}

function center(text, width = 32) {
  const value = clean(text);
  if (value.length >= width) return value.slice(0, width);

  const left = Math.floor((width - value.length) / 2);
  const right = width - value.length - left;

  return ' '.repeat(left) + value + ' '.repeat(right);
}

function right(text, width = 32) {
  const value = clean(text);
  if (value.length >= width) return value.slice(0, width);
  return ' '.repeat(width - value.length) + value;
}

function wrap(text, width = 32) {
  const value = clean(text);
  if (!value) return [];

  const words = value.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }

    if ((current + ' ' + word).length <= width) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
}

function cleanNotes(notes) {
  return clean(notes)
    .replace('[LOCAL]', '')
    .replace('[DELIVERY]', '')
    .replace('[RETIRADA]', '')
    .trim();
}

function esc(...codes) {
  return Buffer.from(codes);
}

function txt(value) {
  return Buffer.from(String(value), 'ascii');
}

function ln(value = '') {
  return txt(`${value}\n`);
}

function splitItemAndPrice(label, price, width = 32) {
  const safeLabel = clean(label);
  const safePrice = clean(price);

  const minGap = 2;
  const maxLabelWidth = width - safePrice.length - minGap;

  if (safeLabel.length <= maxLabelWidth) {
    const spaces = width - safeLabel.length - safePrice.length;
    return [`${safeLabel}${' '.repeat(Math.max(spaces, minGap))}${safePrice}`];
  }

  const wrapped = wrap(safeLabel, maxLabelWidth);
  const result = [];

  for (let i = 0; i < wrapped.length; i++) {
    const part = wrapped[i];

    if (i === wrapped.length - 1) {
      const spaces = width - part.length - safePrice.length;
      result.push(`${part}${' '.repeat(Math.max(spaces, minGap))}${safePrice}`);
    } else {
      result.push(part);
    }
  }

  return result;
}

function formatPedido({ pedido, itens, lojaNome }) {
  const width = 32;
  const parts = [];

  const pedidoNumero = String(pedido.id).padStart(4, '0');
  const obs = cleanNotes(pedido.observacao);

  const mesaNumero = pedido.mesas?.numero;
  const mesaTexto = mesaNumero
    ? `Mesa ${mesaNumero}`
    : clean(pedido.cliente_nome || 'Cliente');

  const batchNumber = Number(itens[0]?.batch_number || 1);
  const isAdditional = batchNumber > 1;

  const totalItens = itens.reduce((sum, item) => {
    return sum + Number(item.quantidade || 0) * Number(item.preco_unitario || 0);
  }, 0);

  parts.push(esc(0x1b, 0x40));
  parts.push(esc(0x1b, 0x21, 0x00));

  // Cabeçalho
  parts.push(esc(0x1b, 0x61, 0x01));
  parts.push(esc(0x1b, 0x45, 0x01));
  parts.push(ln(clean(lojaNome || 'GARDENS LANCHES')));
  parts.push(esc(0x1b, 0x45, 0x00));
  parts.push(ln(line(width)));

  if (isAdditional) {
    parts.push(esc(0x1b, 0x45, 0x01));
    parts.push(ln('ADICIONAL'));
    parts.push(esc(0x1b, 0x45, 0x00));
    parts.push(ln(line(width)));
  }

  // Dados principais
  parts.push(esc(0x1b, 0x61, 0x00));
  parts.push(ln(`Pedido: #${pedidoNumero}`));
  parts.push(ln(`${mesaNumero ? 'Mesa' : 'Cliente'}: ${mesaTexto}`));
  parts.push(ln(line(width)));

  // Título itens
  parts.push(esc(0x1b, 0x61, 0x01));
  parts.push(esc(0x1b, 0x45, 0x01));
  parts.push(ln('ITENS'));
  parts.push(esc(0x1b, 0x45, 0x00));
  parts.push(ln(line(width)));

  // Itens
  parts.push(esc(0x1b, 0x61, 0x00));

  itens.forEach((item, index) => {
    const qtd = Number(item.quantidade || 0);
    const nome = clean(item.produto_nome);
    const subtotal = money(qtd * Number(item.preco_unitario || 0));

    const itemLabel = `${qtd}x ${nome}`;
    const itemLines = splitItemAndPrice(itemLabel, subtotal, width);

    for (const itemLine of itemLines) {
      parts.push(ln(itemLine));
    }

    // linha separadora entre itens
    if (index < itens.length - 1) {
      parts.push(ln(line(width)));
    }
  });

  // Observação
  if (obs) {
    parts.push(ln(line(width)));
    parts.push(esc(0x1b, 0x45, 0x01));
    parts.push(ln('OBS:'));
    parts.push(esc(0x1b, 0x45, 0x00));

    const obsLines = wrap(obs, width);
    for (const obsLine of obsLines) {
      parts.push(ln(obsLine));
    }
  }

  // Total
  parts.push(ln(line(width)));
  parts.push(esc(0x1b, 0x45, 0x01));

  const totalLine = splitItemAndPrice('TOTAL:', money(totalItens), width);
  for (const lineText of totalLine) {
    parts.push(ln(lineText));
  }

  parts.push(esc(0x1b, 0x45, 0x00));
  parts.push(ln(line(width)));

  // Rodapé
  parts.push(esc(0x1b, 0x61, 0x01));
  parts.push(ln('PRODUCAO COZINHA'));

  parts.push(ln(''));
  parts.push(ln(''));
  parts.push(ln(''));

  parts.push(esc(0x1b, 0x40));

  return Buffer.concat(parts);
}

module.exports = {
  formatPedido,
};