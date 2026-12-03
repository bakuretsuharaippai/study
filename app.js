// STEP 1：画像・PDFから文字を読み取る
const PDFJS_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';

const $ = (id) => document.getElementById(id);
let currentLabel = '';
let busy = false;

// ---- 下のタブ切り替え ----
document.querySelectorAll('nav button').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b === button));
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== button.dataset.tab; });
  });
});

// ---- 進捗とエラー ----
function showProgress(text, value) {
  $('progressArea').hidden = false;
  $('status').textContent = text;
  $('progress').value = value;
}

function showError(text) {
  $('error').hidden = false;
  $('error').textContent += text + '\n';
}

// ---- OCR ----
async function createOcrWorker() {
  if (!window.Tesseract) {
    throw new Error('OCRの部品を読み込めません。通信を確認してページを再読み込みしてください。');
  }
  showProgress('OCRを準備中…（初回は時間がかかります）', 0);
  // 日本語と英語の両方を使う
  return Tesseract.createWorker(['jpn', 'eng'], 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') {
        showProgress(`${currentLabel} を読み取り中 ${Math.round(m.progress * 100)}%`, m.progress);
      }
    },
  });
}

// 大きすぎる写真は縮小する（iPhoneのメモリ不足を防ぐ）
async function imageToCanvas(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 1ページ分を読み取り、結果のカードを追加する
async function recognize(worker, canvas, label) {
  currentLabel = label;
  showProgress(`${label} を読み取り中`, 0);
  const { data } = await worker.recognize(canvas);

  const card = document.createElement('div');
  card.className = 'card';
  const title = document.createElement('h2');
  title.textContent = label;
  const preview = document.createElement('img');
  preview.alt = `${label} の元画像`;
  preview.src = canvas.toDataURL('image/jpeg', 0.7);
  const text = document.createElement('textarea');
  text.setAttribute('aria-label', `${label} の読み取り結果`);
  text.value = data.text.trim();
  text.placeholder = '文字を読み取れませんでした。明るい場所で正面から撮り直してください。';
  card.append(title, preview, text);
  $('results').append(card);
}

async function readPdf(worker, file) {
  const pdfjs = await import(PDFJS_BASE + 'build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'build/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: PDFJS_BASE + 'cmaps/', // 日本語PDFの表示に必要
    cMapPacked: true,
    standardFontDataUrl: PDFJS_BASE + 'standard_fonts/',
  });
  try {
    const pdf = await task.promise;
    for (let n = 1; n <= pdf.numPages; n++) {
      showProgress(`PDF ${n}/${pdf.numPages}ページを準備中`, 0);
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2200 / Math.max(base.width, base.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      await recognize(worker, canvas, `${file.name} ${n}ページ`);
      canvas.width = canvas.height = 0; // メモリを解放
    }
  } finally {
    await task.destroy();
  }
}

async function handleFiles(files, isPdf) {
  if (busy || files.length === 0) return;
  busy = true;
  document.querySelectorAll('label.button').forEach((l) => l.classList.add('disabled'));
  $('error').hidden = true;
  $('error').textContent = '';

  let worker;
  let failed = 0;
  try {
    worker = await createOcrWorker();
    for (const [i, file] of files.entries()) {
      try {
        if (isPdf) {
          await readPdf(worker, file);
        } else {
          const canvas = await imageToCanvas(file);
          await recognize(worker, canvas, `画像 ${i + 1}/${files.length}：${file.name}`);
        }
      } catch (e) {
        failed++;
        showError(`${file.name} を読み取れませんでした：${e?.message || e}`);
      }
    }
    showProgress(failed ? '完了（一部失敗しました）' : '読み取りが完了しました', 1);
  } catch (e) {
    $('progressArea').hidden = true;
    showError(`読み取りを開始できませんでした：${e?.message || e}`);
  } finally {
    if (worker) await worker.terminate();
    busy = false;
    document.querySelectorAll('label.button').forEach((l) => l.classList.remove('disabled'));
  }
}

for (const [id, isPdf] of [['imageInput', false], ['pdfInput', true]]) {
  $(id).addEventListener('change', (event) => {
    const files = [...event.target.files];
    event.target.value = ''; // 同じファイルをもう一度選べるようにする
    handleFiles(files, isPdf);
  });
}
