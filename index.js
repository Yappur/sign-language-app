const SIGNS = {
  A: { desc: "Puño cerrado", supported: true },
  B: { desc: "4 dedos extendidos", supported: true },
  C: { desc: "Forma de C", supported: false },
  D: { desc: "Indice arriba", supported: true },
  E: { desc: "Dedos curvados", supported: false },
  F: { desc: "Indice y pulgar en circulo", supported: true },
  G: { desc: "Mano horizontal", supported: false },
  H: { desc: "Indice y medio horizontales", supported: false },
  I: { desc: "Menique arriba", supported: true },
  J: { desc: "Menique con movimiento", supported: false },
  K: { desc: "V con pulgar medio", supported: false },
  L: { desc: "Pulgar e indice en L", supported: true },
  M: { desc: "3 dedos bajo pulgar", supported: false },
  N: { desc: "2 dedos bajo pulgar", supported: false },
  O: { desc: "Forma de O", supported: false },
  P: { desc: "K invertida", supported: false },
  Q: { desc: "G invertida", supported: false },
  R: { desc: "Indice y medio cruzados", supported: false },
  S: { desc: "Puño con pulgar enfrente", supported: true },
  T: { desc: "Pulgar entre indice y medio", supported: false },
  U: { desc: "Dos dedos juntos", supported: false },
  V: { desc: "Dos dedos en V", supported: true },
  W: { desc: "Tres dedos arriba", supported: true },
  X: { desc: "Indice curvado", supported: false },
  Y: { desc: "Pulgar y menique arriba", supported: true },
  Z: { desc: "Indice dibuja Z", supported: false },
};

const RECOGNITION_TEMPLATES = [
  { letter: "A", expected: [0, 0, 0, 0, 0], pinched: false },
  { letter: "B", expected: [0, 1, 1, 1, 1], pinched: false },
  { letter: "D", expected: [0, 1, 0, 0, 0], pinched: false },
  { letter: "F", expected: [1, 1, 0, 0, 0], pinched: true },
  { letter: "I", expected: [0, 0, 0, 0, 1], pinched: false },
  { letter: "L", expected: [1, 1, 0, 0, 0], pinched: false },
  { letter: "S", expected: [1, 0, 0, 0, 0], pinched: false },
  { letter: "V", expected: [0, 1, 1, 0, 0], pinched: false },
  { letter: "W", expected: [0, 1, 1, 1, 0], pinched: false },
  { letter: "Y", expected: [1, 0, 0, 0, 1], pinched: false },
];

let cameraActive = false;
let mpCamera = null;
let hands = null;
let currentLetter = "—";
let phrase = "";
let mode = "letra";
let lastAdded = 0;
let addCooldown = 1200;
let frameCount = 0,
  lastFpsTime = Date.now();
let currentConfidence = 0;
let holdFrames = 0;
let pendingLetter = null;
let predictionHistory = [];
const HOLD_REQUIRED = 18;
const HISTORY_SIZE = 10;
const STABLE_VOTE_REQUIRED = 6;

const video = document.getElementById("video");
const overlayCanvas = document.getElementById("overlay-canvas");
const ctx = overlayCanvas.getContext("2d");
const placeholder = document.getElementById("camera-placeholder");
const resultBar = document.getElementById("result-bar");
const detectedLetter = document.getElementById("detected-letter");
const detectedWord = document.getElementById("detected-word");
const confBar = document.getElementById("conf-bar");
const confLabel = document.getElementById("conf-label");
const statusDot = document.getElementById("status-dot");
const phraseDisplay = document.getElementById("phrase-display");
const logList = document.getElementById("log-list");
const camBtn = document.getElementById("cam-btn");

function log(msg, type = "info") {
  const colors = {
    info: "var(--color-text-secondary)",
    ok: "#1D9E75",
    warn: "#BA7517",
    err: "#E24B4A",
  };
  logList.innerHTML += `<span style="color:${colors[type] || colors.info}">${msg}</span><br>`;
  logList.scrollTop = logList.scrollHeight;
  if (logList.children.length > 8) logList.removeChild(logList.firstChild);
}

function buildGuide() {
  const grid = document.getElementById("sign-grid");
  Object.entries(SIGNS).forEach(([letter, data]) => {
    const card = document.createElement("div");
    card.className = `sign-card${data.supported ? "" : " unsupported"}`;
    card.id = `sign-${letter}`;
    card.innerHTML = `<span class="sign-label">${letter}${data.supported ? "" : " (beta)"}</span><span class="sign-desc">${data.desc}</span>`;
    card.title = data.supported
      ? data.desc
      : `${data.desc}. Aun no calibrada para deteccion estable.`;
    grid.appendChild(card);
  });
}

function setMode(m) {
  mode = m;
  document.getElementById("btn-letra").className =
    "mode-btn" + (m === "letra" ? " selected" : "");
  document.getElementById("btn-palabra").className =
    "mode-btn" + (m === "palabra" ? " selected" : "");
  addCooldown = m === "letra" ? 1200 : 2000;
  log(`Modo: ${m === "letra" ? "letra a letra" : "palabras"}`, "info");
}

function addSpace() {
  phrase += " ";
  updatePhrase();
}
function deleteLast() {
  phrase = phrase.slice(0, -1);
  updatePhrase();
}
function clearPhrase() {
  phrase = "";
  updatePhrase();
}
function updatePhrase() {
  phraseDisplay.textContent = phrase || "_";
}

function highlightSign(letter) {
  document
    .querySelectorAll(".sign-card")
    .forEach((c) => c.classList.remove("active"));
  const el = document.getElementById(`sign-${letter}`);
  if (el) {
    el.classList.add("active");
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function classifyLandmarks(landmarks) {
  if (!landmarks || landmarks.length < 21) return null;
  const fingerTips = [4, 8, 12, 16, 20];
  const pipJoints = [3, 6, 10, 14, 18];
  const mcpJoints = [2, 5, 9, 13, 17];

  function dist(a, b) {
    return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
  }

  const extended = fingerTips.map((tip, i) => {
    if (i === 0) {
      const thumbTip = landmarks[4];
      const thumbBase = landmarks[2];
      const indexMcp = landmarks[5];
      return dist(thumbTip, indexMcp) > dist(thumbBase, indexMcp) * 1.1 ? 1 : 0;
    }
    const tipToMcp = dist(landmarks[tip], landmarks[mcpJoints[i]]);
    const pipToMcp = dist(landmarks[pipJoints[i]], landmarks[mcpJoints[i]]);
    const yExtended = landmarks[tip].y < landmarks[pipJoints[i]].y;
    const geomExtended = tipToMcp > pipToMcp * 1.05;
    return yExtended && geomExtended ? 1 : 0;
  });

  const thumbIdxDist = dist(landmarks[4], landmarks[8]);
  const palmSize = dist(landmarks[0], landmarks[9]);
  const pinched = thumbIdxDist < palmSize * 0.34;

  function scoreTemplate(template) {
    let score = 0;
    for (let i = 0; i < 5; i++) {
      if (template.expected[i] === extended[i]) score += 0.16;
    }

    if (template.letter === "F") {
      score += pinched ? 0.2 : -0.15;
    } else {
      score += !pinched ? 0.08 : -0.05;
    }

    if (template.letter === "L") {
      const idxPinkyDist =
        dist(landmarks[8], landmarks[20]) / (palmSize || 0.0001);
      score += idxPinkyDist > 0.95 ? 0.08 : -0.05;
    }

    if (template.letter === "B") {
      const flatness =
        Math.abs(landmarks[8].y - landmarks[12].y) +
        Math.abs(landmarks[12].y - landmarks[16].y);
      score += flatness < 0.09 ? 0.08 : -0.05;
    }

    return Math.max(0, Math.min(0.99, score));
  }

  let best = null;
  let secondBest = null;
  for (const template of RECOGNITION_TEMPLATES) {
    const score = scoreTemplate(template);
    if (!best || score > best.confidence) {
      secondBest = best;
      best = { letter: template.letter, confidence: score };
    } else if (!secondBest || score > secondBest.confidence) {
      secondBest = { letter: template.letter, confidence: score };
    }
  }

  const margin =
    best && secondBest ? best.confidence - secondBest.confidence : 0;
  if (!best || best.confidence < 0.72 || margin < 0.06) return null;
  return best;
}

function pushPrediction(result) {
  predictionHistory.push(result);
  if (predictionHistory.length > HISTORY_SIZE) predictionHistory.shift();
}

function getStablePrediction() {
  if (predictionHistory.length < HISTORY_SIZE) return null;
  const voteMap = {};
  for (const p of predictionHistory) {
    const key = p?.letter || "__none__";
    if (!voteMap[key]) voteMap[key] = { count: 0, confSum: 0 };
    voteMap[key].count += 1;
    voteMap[key].confSum += p?.confidence || 0;
  }
  const ranked = Object.entries(voteMap).sort(
    (a, b) => b[1].count - a[1].count,
  );
  const [bestKey, stats] = ranked[0];
  if (bestKey === "__none__" || stats.count < STABLE_VOTE_REQUIRED) return null;
  return { letter: bestKey, confidence: stats.confSum / stats.count };
}

function onResults(results) {
  frameCount++;
  const now = Date.now();
  if (now - lastFpsTime >= 1000) {
    document.getElementById("fps-counter").textContent = `${frameCount} fps`;
    frameCount = 0;
    lastFpsTime = now;
  }

  overlayCanvas.width = video.videoWidth || 640;
  overlayCanvas.height = video.videoHeight || 480;
  ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    statusDot.className = "active";
    const lm = results.multiHandLandmarks[0];

    if (window.drawConnectors && window.HAND_CONNECTIONS) {
      drawConnectors(ctx, lm, HAND_CONNECTIONS, {
        color: "rgba(93,202,165,0.6)",
        lineWidth: 2,
      });
      drawLandmarks(ctx, lm, {
        color: "#5DCAA5",
        lineWidth: 1,
        radius: 3,
      });
    } else {
      lm.forEach((p) => {
        const x = p.x * overlayCanvas.width;
        const y = p.y * overlayCanvas.height;
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#5DCAA5";
        ctx.fill();
      });
    }

    const rawResult = classifyLandmarks(lm);
    pushPrediction(rawResult);
    const result = getStablePrediction();

    if (result) {
      if (result.letter === pendingLetter) {
        holdFrames++;
      } else {
        pendingLetter = result.letter;
        holdFrames = 1;
      }

      currentConfidence = result.confidence;
      currentLetter = result.letter;
      detectedLetter.textContent = result.letter;
      detectedWord.textContent = SIGNS[result.letter]?.desc || result.letter;
      confBar.style.width = Math.round(result.confidence * 100) + "%";
      confBar.style.background =
        result.confidence > 0.82
          ? "#5DCAA5"
          : result.confidence > 0.72
            ? "#EF9F27"
            : "#E24B4A";
      confLabel.textContent = Math.round(result.confidence * 100) + "%";
      highlightSign(result.letter);

      if (
        holdFrames >= HOLD_REQUIRED &&
        now - lastAdded > addCooldown &&
        result.confidence > 0.72
      ) {
        phrase += result.letter;
        updatePhrase();
        lastAdded = now;
        holdFrames = 0;
        log(
          `Seña detectada: "${result.letter}" (${Math.round(result.confidence * 100)}%)`,
          "ok",
        );
      }

      const holdPct = Math.min(holdFrames / HOLD_REQUIRED, 1);
      const cx = overlayCanvas.width * lm[0].x;
      const cy = overlayCanvas.height * lm[0].y - 30;
      ctx.beginPath();
      ctx.arc(cx, cy, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * holdPct);
      ctx.strokeStyle = "#5DCAA5";
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      pendingLetter = null;
      holdFrames = 0;
      currentLetter = "—";
      detectedLetter.textContent = "—";
      detectedWord.textContent = "Seña no reconocida o inestable";
      confBar.style.width = "0%";
      confLabel.textContent = "—";
    }
  } else {
    statusDot.className = "";
    currentLetter = "—";
    detectedLetter.textContent = "—";
    detectedWord.textContent = "Sin mano detectada";
    confBar.style.width = "0%";
    confLabel.textContent = "0%";
    pendingLetter = null;
    holdFrames = 0;
    predictionHistory = [];
    document
      .querySelectorAll(".sign-card")
      .forEach((c) => c.classList.remove("active"));
  }
}

async function toggleCamera() {
  if (cameraActive) {
    if (mpCamera) mpCamera.stop();
    video.srcObject?.getTracks().forEach((t) => t.stop());
    cameraActive = false;
    camBtn.textContent = "Iniciar cámara";
    placeholder.style.display = "flex";
    resultBar.style.display = "none";
    statusDot.className = "";
    log("Cámara detenida.", "warn");
    return;
  }

  camBtn.textContent = "Iniciando...";
  camBtn.disabled = true;
  log("Solicitando acceso a cámara...", "info");

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: "user" },
    });
    video.srcObject = stream;
    await video.play();
    placeholder.style.display = "none";
    resultBar.style.display = "flex";
    cameraActive = true;
    camBtn.textContent = "Detener cámara";
    camBtn.disabled = false;
    log("Cámara activa.", "ok");

    if (typeof Hands !== "undefined") {
      log("Cargando MediaPipe Hands...", "info");
      hands = new Hands({
        locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`,
      });
      hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 1,
        minDetectionConfidence: 0.75,
        minTrackingConfidence: 0.75,
      });
      hands.onResults(onResults);

      if (typeof Camera !== "undefined") {
        mpCamera = new Camera(video, {
          onFrame: async () => {
            await hands.send({ image: video });
          },
          width: 640,
          height: 480,
        });
        mpCamera.start();
        log("MediaPipe activo.", "ok");
      } else {
        startFallbackLoop();
      }
    } else {
      log("MediaPipe no disponible, usando modo demo.", "warn");
      startDemoMode();
    }
  } catch (err) {
    camBtn.textContent = "Iniciar cámara";
    camBtn.disabled = false;
    statusDot.className = "error";
    log(`Error: ${err.message}`, "err");
    placeholder.querySelector("p").textContent =
      "No se pudo acceder a la cámara";
  }
}

function startFallbackLoop() {
  const processFrame = async () => {
    if (!cameraActive) return;
    if (hands && video.readyState >= 2) {
      try {
        await hands.send({ image: video });
      } catch (e) {}
    }
    requestAnimationFrame(processFrame);
  };
  requestAnimationFrame(processFrame);
}

function startDemoMode() {
  log("Modo demo: señas simuladas.", "warn");
  const letters = Object.keys(SIGNS);
  let i = 0;
  const interval = setInterval(() => {
    if (!cameraActive) {
      clearInterval(interval);
      return;
    }
    const letter = letters[i % letters.length];
    const conf = 0.75 + Math.random() * 0.2;
    currentLetter = letter;
    detectedLetter.textContent = letter;
    detectedWord.textContent = SIGNS[letter]?.desc || letter;
    confBar.style.width = Math.round(conf * 100) + "%";
    confLabel.textContent = Math.round(conf * 100) + "%";
    highlightSign(letter);
    statusDot.className = "active";
    i++;
  }, 2000);
}

buildGuide();
log('Interfaz lista. Presioná "Iniciar cámara".', "ok");
