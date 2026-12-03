import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import QRCode from 'qrcode';

const [destination, directory] = process.argv.slice(2);
if (!destination || !directory) throw new Error('Uso: node scripts/launch-kit.mjs URL_HTTPS cartella');
const publicUrl = new URL(destination);
if (publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password) {
  throw new Error('Usa un indirizzo HTTPS pubblico, senza credenziali.');
}
const out = resolve(directory);
await mkdir(out, { recursive: true });
const logo = (await readFile(new URL('../assets/market-brand.png',import.meta.url))).toString('base64');
const qr = await QRCode.toBuffer(publicUrl.href, { width: 720, margin: 4, errorCorrectionLevel: 'M' });
await writeFile(join(out,'qr-installazione.png'),qr);
const urlText = publicUrl.href.replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[char]);

await writeFile(join(out,'locandina.html'),`<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Eventi e Fiere Market</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;background:#f8eee9;color:#091e46;font-family:Arial,sans-serif}
article{width:min(100%,210mm);min-height:297mm;margin:auto;padding:17mm;display:grid;align-content:space-between;gap:7mm}
header{display:flex;align-items:center;gap:5mm;font-weight:800;font-size:6mm}
header img{width:20mm;height:20mm;border-radius:4mm}
h1{font-size:23mm;line-height:.96;letter-spacing:-.06em;margin:0;max-width:170mm}
h1 strong{color:#b91d32}
p{font-size:6mm;line-height:1.26;max-width:150mm;margin:4mm 0}
section{display:flex;gap:8mm;align-items:center}
section img{width:54mm;height:54mm;border-radius:2mm}
a{color:#a4142a;overflow-wrap:anywhere}
small{font-size:4mm}
@media(max-width:600px){article{padding:7mm;min-height:100vh}h1{font-size:16mm}p{font-size:5mm}section img{width:40mm;height:40mm}}
</style>
</head>
<body><article>
<header><img alt="" src="data:image/png;base64,${logo}">EVENTI E FIERE MARKET</header>
<div><h1>Il mercatino<br>che non <strong>chiude mai.</strong></h1>
<p>Compra, vendi e scopri oggetti di seconda mano. Gli annunci base sono gratuiti.</p></div>
<section><img alt="Codice QR per aprire il marketplace" src="data:image/png;base64,${qr.toString('base64')}">
<div><p><strong>Inquadra e apri il marketplace</strong></p><small><a href="${urlText}">${urlText}</a></small></div></section>
</article></body></html>`);
