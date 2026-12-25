const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const PORT = process.env.PORT || 3000;
const TOKEN = process.env.MP_ACCESS_TOKEN || '';
const SIMULAR = process.env.SIMULAR_PAGAMENTO === '1'; // só para testes no seu computador
const PRECO = 2.0;
const VALIDADE = 60 * 60 * 1000; // arquivos apagados após 1 hora
const FFMPEG = process.env.FFMPEG_PATH || require('ffmpeg-static');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'figurinhas-'));

const app = express();
app.set('trust proxy', 1);
app.use(express.static(path.join(__dirname, 'public')));

const pedidos = new Map();
const usos = new Map();
const upload = multer({ dest: DIR, limits: { fileSize: 8 * 1024 * 1024, files: 2, fields: 3 } });

const apagar = (...arquivos) => arquivos.forEach(a => a && fs.rm(a, { force: true }, () => {}));

setInterval(() => {
  for (const [id, p] of pedidos) {
    if (Date.now() - p.criado > VALIDADE) { apagar(p.video); pedidos.delete(id); }
  }
  usos.clear();
}, 10 * 60 * 1000).unref();

// Só aceita formatos conhecidos, identificados pelo conteúdo do arquivo
function formatoAudio(arquivo) {
  const b = Buffer.alloc(12);
  const fd = fs.openSync(arquivo, 'r');
  fs.readSync(fd, b, 0, 12, 0);
  fs.closeSync(fd);
  const txt = b.toString('latin1');
  if (txt.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return 'mp3';
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'aac';
  if (txt.startsWith('OggS')) return 'ogg';
  if (txt.startsWith('RIFF') && txt.slice(8) === 'WAVE') return 'wav';
  if (txt.slice(4, 8) === 'ftyp') return 'mov';
  if (b.readUInt32BE(0) === 0x1a45dfa3) return 'matroska';
  return null;
}

function gerarVideo(imagem, audio, formato, saida) {
  const args = [
    '-y', '-loglevel', 'error',
    '-protocol_whitelist', 'file', '-f', 'png_pipe', '-i', imagem,
    '-protocol_whitelist', 'file', '-f', formato, '-i', audio,
    // repete a imagem enquanto durar o áudio (máximo de 10 s)
    '-filter_complex', '[0:v]scale=512:512,loop=loop=-1:size=1,fps=15,format=yuv420p[v]',
    '-map', '[v]', '-map', '1:a:0', '-t', '10', '-shortest',
    '-c:v', 'libx264', '-tune', 'stillimage', '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart', saida,
  ];
  return new Promise((ok, erro) =>
    execFile(FFMPEG, args, { timeout: 60000 }, e => (e ? erro(e) : ok())));
}

async function mercadoPago(rota, opcoes = {}) {
  const r = await fetch('https://api.mercadopago.com' + rota, {
    ...opcoes,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...opcoes.headers },
  });
  const dados = await r.json();
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${dados.message}`);
  return dados;
}

app.post('/api/pedidos',
  upload.fields([{ name: 'imagem', maxCount: 1 }, { name: 'audio', maxCount: 1 }]),
  async (req, res) => {
    const imagem = req.files?.imagem?.[0]?.path;
    const audio = req.files?.audio?.[0]?.path;
    let video;
    try {
      if (!TOKEN && !SIMULAR) return res.status(503).json({ erro: 'Pagamento ainda não configurado.' });
      const email = String(req.body.email || '').trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ erro: 'Informe um e-mail válido.' });
      if (!imagem || !audio) return res.status(400).json({ erro: 'Envie a imagem e o áudio.' });

      const n = (usos.get(req.ip) || 0) + 1;
      usos.set(req.ip, n);
      if (n > 10) return res.status(429).json({ erro: 'Muitos pedidos. Aguarde alguns minutos.' });

      const formato = formatoAudio(audio);
      if (!formato) return res.status(400).json({ erro: 'Formato de áudio não aceito. Use MP3, M4A, OGG ou WAV.' });

      const id = crypto.randomUUID();
      video = path.join(DIR, id + '.mp4');
      try { await gerarVideo(imagem, audio, formato, video); }
      catch { apagar(video); return res.status(400).json({ erro: 'Não consegui ler esse arquivo. Tente outro áudio.' }); }

      const pedido = { criado: Date.now(), video };
      let pix = { qr: null, copiaECola: 'MODO DE TESTE - nenhum valor é cobrado' };

      if (!SIMULAR) {
        const pag = await mercadoPago('/v1/payments', {
          method: 'POST',
          headers: { 'X-Idempotency-Key': id },
          body: JSON.stringify({
            transaction_amount: PRECO,
            description: 'Figurinha com som',
            payment_method_id: 'pix',
            external_reference: id,
            payer: { email },
          }),
        });
        const t = pag.point_of_interaction.transaction_data;
        pedido.pagamento = pag.id;
        pix = { qr: t.qr_code_base64, copiaECola: t.qr_code };
      }

      pedidos.set(id, pedido);
      res.json({ id, preco: PRECO, simulado: SIMULAR, ...pix });
    } catch (e) {
      console.error(e.message);
      apagar(video);
      res.status(502).json({ erro: 'Não foi possível gerar o Pix. Tente de novo.' });
    } finally {
      apagar(imagem, audio);
    }
  });

// A confirmação é sempre consultada no Mercado Pago, nunca no navegador
async function estaPago(id, p) {
  if (SIMULAR) return true;
  if (!p.pago) {
    const pag = await mercadoPago('/v1/payments/' + p.pagamento);
    p.pago = pag.status === 'approved' && pag.external_reference === id && pag.transaction_amount >= PRECO;
  }
  return p.pago;
}

app.get(['/api/pedidos/:id', '/api/pedidos/:id/download'], async (req, res) => {
  const p = pedidos.get(req.params.id);
  if (!p) return res.status(404).json({ erro: 'Pedido expirado ou inexistente.' });
  try {
    const pago = await estaPago(req.params.id, p);
    if (!req.path.endsWith('/download')) return res.json({ pago });
    if (!pago) return res.status(402).json({ erro: 'Pagamento não confirmado.' });
    res.download(p.video, 'figurinha-com-som.mp4');
  } catch (e) {
    console.error(e.message);
    res.status(502).json({ erro: 'Não consegui consultar o pagamento.' });
  }
});

app.use((e, req, res, next) =>
  res.status(400).json({ erro: e.code === 'LIMIT_FILE_SIZE' ? 'Arquivo maior que 8 MB.' : 'Envio inválido.' }));

app.listen(PORT, () => console.log(`http://localhost:${PORT}` + (SIMULAR ? ' (PAGAMENTO SIMULADO)' : '')));
