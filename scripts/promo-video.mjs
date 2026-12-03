import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, resolve } from 'node:path';

function ffmpeg(args, cwd) {
  return new Promise((ok, fail) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], { cwd, stdio: 'inherit' });
    child.on('error', fail);
    child.on('exit', status => status === 0 ? ok() : fail(new Error('FFmpeg ha restituito ' + status)));
  });
}

const [manifestPath, outputPath] = process.argv.slice(2);
if (!manifestPath || !outputPath || extname(outputPath).toLowerCase() !== '.mp4') {
  throw new Error('Uso: node scripts/promo-video.mjs manifest.json video.mp4');
}
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
if (manifest.status !== 'active' || manifest.socialConsent !== true || manifest.expiresAt &&
    (!Number.isFinite(Date.parse(manifest.expiresAt)) || Date.parse(manifest.expiresAt) <= Date.now())) {
  throw new Error('Serve un annuncio attivo, con consenso social e senza scadenza trascorsa.');
}
if (!Array.isArray(manifest.photos) || manifest.photos.length < 1 || manifest.photos.length > 6 ||
    typeof manifest.title !== 'string' || !manifest.title.trim() || !Number.isSafeInteger(manifest.priceCents) ||
    manifest.priceCents < 0 || !manifest.logo) {
  throw new Error('Il manifesto richiede titolo, prezzo, logo e da una a sei fotografie.');
}
if (manifest.music && manifest.musicLicenseConfirmed !== true) {
  throw new Error('Conferma i diritti di utilizzo della traccia musicale.');
}

const localFile = async path => {
  if (typeof path !== 'string' || /^[a-z][a-z0-9+.-]*:/i.test(path)) throw new Error('Usa un percorso locale.');
  const file = isAbsolute(path) ? path : resolve(path);
  await access(file);
  return file;
};
const photos = await Promise.all(manifest.photos.map(localFile));
const logo = await localFile(manifest.logo);
const music = manifest.music ? await localFile(manifest.music) : null;
const temporary = await mkdtemp(tmpdir() + '/evf-promo-');
const title = Array.from(manifest.title.replace(/\s+/g, ' ').trim()).slice(0, 40).join('');
const price = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(manifest.priceCents / 100);
const caption = 'Scopri Eventi e Fiere Market';
const advertisedDays = (manifest.presence?.days ?? []).filter(({ day }) =>
  typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
).map(({ day }) => day);
const uniqueDays = [...new Set(advertisedDays)].sort();
const shortDates = uniqueDays.slice(0, 3).map(day => {
  const [year, month, date] = day.split('-');
  return date + '/' + month + '/' + year;
});
const presence = shortDates.length ? [
  'Tucano Fiere · Codevilla',
  shortDates.join(' · ') + (uniqueDays.length > 3 ? ' · altre date nel post' : ''),
] : [];

try {
  await writeFile(temporary + '/title.txt', title);
  await writeFile(temporary + '/price.txt', price);
  await writeFile(temporary + '/caption.txt', caption);
  await writeFile(temporary + '/presence.txt', presence.join('\n'));
  const filters = [
    '[0:v]scale=864:950:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:260:color=0x251A1C,setsar=1[photo]',
    '[1:v]scale=180:150:force_original_aspect_ratio=decrease[logo]',
    '[photo][logo]overlay=(W-w)/2:60',
    "drawtext=textfile=title.txt:expansion=none:fontsize=44:fontcolor=white:x=(w-tw)/2:y=1300",
    "drawtext=textfile=price.txt:expansion=none:fontsize=77:fontcolor=white:x=(w-tw)/2:y=1460",
    ...(presence.length ? [
      "drawtext=textfile=presence.txt:expansion=none:fontsize=29:line_spacing=8:fontcolor=white:x=(w-tw)/2:y=1570",
    ] : []),
    "drawtext=textfile=caption.txt:expansion=none:fontsize=35:fontcolor=white:x=(w-tw)/2:y=1750",
    'fade=in:st=0:d=0.25,fade=out:st=2.75:d=0.25',
  ];
  for (const [index, photo] of photos.entries()) {
    await ffmpeg(['-loop', '1', '-i', photo, '-i', logo, '-filter_complex_threads', '2',
      '-filter_complex', filters.slice(0, 2).join(';') + ';' + filters.slice(2).join(','),
      '-t', '3', '-r', '30', '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'fast',
      '-pix_fmt', 'yuv420p', 'slide-' + index + '.mp4'], temporary);
  }
  await writeFile(temporary + '/slides.txt', photos.map((_, index) => "file 'slide-" + index + ".mp4'").join('\n'));
  const soundtrack = music ? ['-stream_loop', '-1', '-i', music, '-map', '0:v:0', '-map', '1:a:0',
    '-af', 'volume=0.23', '-c:a', 'aac', '-shortest'] : [];
  await ffmpeg(['-f', 'concat', '-safe', '1', '-i', 'slides.txt', ...soundtrack, '-c:v', 'copy',
    '-movflags', '+faststart', '-n', resolve(outputPath)], temporary);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
