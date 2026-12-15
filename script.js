const image = document.getElementById("original-artwork");
const overlay = document.getElementById("hover-overlay");
const keyboardOverlay = document.getElementById("keyboard-overlay");
const clickEffects = document.getElementById("click-effects");
const volumeControl = document.getElementById("volume-control");
const volumeValue = document.getElementById("volume-value");
const context = overlay.getContext("2d");
const keyboardContext = keyboardOverlay.getContext("2d");
const notasPorSimbolo = Object.freeze({
  "=": "C4",
  "-": "D4",
  "/": "E4",
  "\\": "F4",
  "(": "G4",
  ")": "A4",
  "^": "B4",
  "|": "C5",
  "_": "D5",
  "#": "E5",
  "!": "F5",
  "~": "G5",
  ".": "A5",
});
const notasPorTecla = Object.freeze({
  a: "C4",
  s: "D4",
  d: "E4",
  f: "F4",
  g: "G4",
  h: "A4",
  j: "B4",
  k: "C5",
  l: "D5",
  w: "E5",
  e: "F5",
  r: "G5",
  t: "A5",
});
const availableNotes = new Set(Object.values(notasPorSimbolo));
window.notasPorSimbolo = notasPorSimbolo;
window.notasPorTecla = notasPorTecla;
let synth;
let masterGain;
let audioStartPromise;
const heldKeys = new Map();
const startedKeys = new Set();
const activeKeyboardNotes = new Set();
let symbolPixelsByNote;
let volume = Number(volumeControl.value) / 100;
const inkThreshold = 150;
let imageData;
let hoveredPixels = [];
let hoveredBounds;
let fadingBounds;
let clearTimer;
let symbolPixelIndexPromise;

function startAudio() {
  if (!window.Tone) {
    return Promise.reject(new Error("Tone.js no está disponible. Comprueba la conexión al CDN."));
  }

  if (!audioStartPromise) {
    audioStartPromise = window.Tone.start().catch((error) => {
      audioStartPromise = undefined;
      throw error;
    });
  }

  return audioStartPromise;
}

function getSynth() {
  if (!synth) {
    masterGain = new window.Tone.Gain(volume).toDestination();
    synth = new window.Tone.PolySynth({
      voice: window.Tone.Synth,
      maxPolyphony: 12,
      options: {
        oscillator: { type: "triangle" },
        envelope: {
          attack: 0.012,
          decay: 0.14,
          sustain: 0.12,
          release: 0.2,
        },
      },
    }).connect(masterGain);
  }

  return synth;
}

async function playNote(note) {
  if (!availableNotes.has(note)) {
    throw new RangeError(`Nota no compatible: ${note}. Usa una nota de notasPorSimbolo.`);
  }

  await startAudio();
  getSynth();
  synth.triggerAttackRelease(note, "8n", undefined, 0.7);
}

window.playNote = playNote;

function isEditableTarget(target) {
  return target instanceof Element
    && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

function releaseHeldKey(key) {
  const note = heldKeys.get(key);
  if (!note) {
    return;
  }

  heldKeys.delete(key);
  startAudio().then(() => {
    if (startedKeys.delete(key)) {
      synth.triggerRelease(note);
    }
  }).catch((error) => {
    console.error(`No se pudo liberar la nota de la tecla ${key.toUpperCase()}.`, error);
  });
}

document.addEventListener("keydown", (event) => {
  if (
    event.repeat
    || event.ctrlKey
    || event.metaKey
    || event.altKey
    || isEditableTarget(event.target)
  ) {
    return;
  }

  const key = event.key.toLowerCase();
  const note = notasPorTecla[key];
  if (!note || heldKeys.has(key)) {
    return;
  }

  event.preventDefault();
  const audioReady = startAudio();
  heldKeys.set(key, note);
  activeKeyboardNotes.add(note);
  renderKeyboardHighlights();
  audioReady.then(() => {
    if (!heldKeys.has(key)) {
      return;
    }

    getSynth().triggerAttack(note, undefined, 0.7);
    startedKeys.add(key);
  }).catch((error) => {
    console.error(`No se pudo reproducir la nota de la tecla ${event.key.toUpperCase()}.`, error);
  });
});

document.addEventListener("keyup", (event) => {
  const key = event.key.toLowerCase();
  if (!heldKeys.has(key)) {
    return;
  }

  event.preventDefault();
  activeKeyboardNotes.delete(heldKeys.get(key));
  renderKeyboardHighlights();
  releaseHeldKey(key);
});

window.addEventListener("blur", () => {
  activeKeyboardNotes.clear();
  renderKeyboardHighlights();
  for (const key of heldKeys.keys()) {
    releaseHeldKey(key);
  }
});

volumeControl.addEventListener("input", () => {
  volume = Number(volumeControl.value) / 100;
  volumeValue.value = `${volumeControl.value}%`;
  volumeValue.textContent = volumeValue.value;
  masterGain?.gain.rampTo(volume, 0.05);
});

function initializeOverlay() {
  if (!image.naturalWidth || imageData) {
    return;
  }

  overlay.width = image.naturalWidth;
  overlay.height = image.naturalHeight;
  keyboardOverlay.width = image.naturalWidth;
  keyboardOverlay.height = image.naturalHeight;

  const source = document.createElement("canvas");
  source.width = image.naturalWidth;
  source.height = image.naturalHeight;

  try {
    const sourceContext = source.getContext("2d", { willReadFrequently: true });
    sourceContext.drawImage(image, 0, 0);
    imageData = sourceContext.getImageData(0, 0, source.width, source.height);
  } catch (error) {
    console.error(
      "No se pudieron leer los píxeles de la obra. Sirve CC.jpg desde el mismo origen o habilita CORS para mantener las interacciones por símbolo.",
      error,
    );
    return;
  }

  if (activeKeyboardNotes.size) {
    renderKeyboardHighlights();
  }
}

image.addEventListener("load", initializeOverlay);
if (image.complete) {
  initializeOverlay();
}

function isInk(x, y) {
  if (x < 0 || y < 0 || x >= imageData.width || y >= imageData.height) {
    return false;
  }

  return imageData.data[(y * imageData.width + x) * 4] < inkThreshold;
}

function findNearestInk(x, y, radius) {
  let nearest;
  let nearestDistance = Infinity;

  for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
    for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
      if (!isInk(x + offsetX, y + offsetY)) {
        continue;
      }

      const distance = offsetX * offsetX + offsetY * offsetY;
      if (distance < nearestDistance) {
        nearest = (y + offsetY) * imageData.width + x + offsetX;
        nearestDistance = distance;
      }
    }
  }

  return nearest;
}

function readComponent(seed) {
  const width = imageData.width;
  const pending = [seed];
  const visited = new Set(pending);
  const pixels = [];
  let left = width;
  let right = 0;
  let top = imageData.height;
  let bottom = 0;

  while (pending.length) {
    const pixel = pending.pop();
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    pixels.push(pixel);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);

    for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
      for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
        if (offsetX === 0 && offsetY === 0) {
          continue;
        }

        const nextX = x + offsetX;
        const nextY = y + offsetY;
        const next = nextY * width + nextX;
        if (!visited.has(next) && isInk(nextX, nextY)) {
          visited.add(next);
          pending.push(next);
        }
      }
    }
  }

  return { pixels, left, right, top, bottom };
}

function getSymbolShape(component) {
  const fragments = matchingFragments(component, 10);
  const components = [component, ...fragments];
  const pixels = components.flatMap((part) => part.pixels);
  const left = Math.min(...components.map((part) => part.left));
  const right = Math.max(...components.map((part) => part.right));
  const top = Math.min(...components.map((part) => part.top));
  const bottom = Math.max(...components.map((part) => part.bottom));
  const width = right - left + 1;
  const height = bottom - top + 1;
  const density = pixels.length / (width * height);
  const rowCounts = new Uint16Array(height);
  const rowXTotals = new Float64Array(height);
  const rowMinX = new Int32Array(height).fill(imageData.width);
  const rowMaxX = new Int32Array(height).fill(-1);
  const columnCounts = new Uint16Array(width);

  for (const pixel of pixels) {
    const x = pixel % imageData.width;
    const y = Math.floor(pixel / imageData.width);
    const row = y - top;
    rowCounts[row] += 1;
    rowXTotals[row] += x;
    rowMinX[row] = Math.min(rowMinX[row], x);
    rowMaxX[row] = Math.max(rowMaxX[row], x);
    columnCounts[x - left] += 1;
  }

  const centerXByRow = Array.from(rowCounts, (count, row) => (
    count ? rowXTotals[row] / count : undefined
  )).filter((value) => value !== undefined);
  const third = Math.ceil(centerXByRow.length / 3);
  const rowWidthByRow = Array.from(rowCounts, (count, row) => (
    count ? rowMaxX[row] - rowMinX[row] + 1 : undefined
  )).filter((value) => value !== undefined);
  const topCenter = centerXByRow.slice(0, third)
    .reduce((sum, value, _, array) => sum + value / array.length, 0);
  const middleCenter = centerXByRow.slice(third, -third)
    .reduce((sum, value, _, array) => sum + value / array.length, 0);
  const bottomCenter = centerXByRow.slice(-third)
    .reduce((sum, value, _, array) => sum + value / array.length, 0);
  const topWidth = rowWidthByRow.slice(0, Math.ceil(rowWidthByRow.length / 3))
    .reduce((sum, value, _, array) => sum + value / array.length, 0);
  const bottomWidth = rowWidthByRow.slice(-Math.ceil(rowWidthByRow.length / 3))
    .reduce((sum, value, _, array) => sum + value / array.length, 0);
  const prominentRows = Array.from(rowCounts).filter((count) => count >= Math.max(2, width * 0.18)).length;
  const prominentColumns = Array.from(columnCounts)
    .filter((count) => count >= Math.max(2, height * 0.18)).length;

  return {
    components,
    pixels,
    left,
    right,
    top,
    bottom,
    width,
    height,
    density,
    topCenter,
    middleCenter,
    bottomCenter,
    topWidth,
    bottomWidth,
    prominentRows,
    prominentColumns,
  };
}

function identifySymbolShape(shape) {
  const { width, height, density, pixels, prominentRows, prominentColumns } = shape;
  const ratio = width / height;
  const componentCount = shape.components.length;
  const isTwoBarEquals = componentCount === 2 && shape.components.every((part) => (
    part.right - part.left + 1 > (part.bottom - part.top + 1) * 2.2
  ));

  if (width <= 9 && height <= 9) {
    return ".";
  }

  if (ratio > 2.4 && prominentRows <= 1) {
    const rowPhase = ((shape.top - 272) % 51 + 51) % 51;
    if (rowPhase > 34) {
      return "_";
    }
    return "-";
  }

  if (height > width * 2.2 && prominentColumns <= 5) {
    if (componentCount > 1 && height > 18) {
      return "!";
    }
    return "|";
  }

  if (isTwoBarEquals && ratio > 0.65 && prominentRows >= 2) {
    return "=";
  }

  if (ratio > 1.5 && height <= 12 && prominentRows > 1) {
    return "~";
  }

  if (ratio < 0.48 && height > 12) {
    if (Math.abs(shape.topCenter - shape.bottomCenter) > width * 0.25) {
      return shape.topCenter > shape.bottomCenter ? "/" : "\\";
    }

    return shape.middleCenter < (shape.topCenter + shape.bottomCenter) / 2 ? "(" : ")";
  }

  if (
    ratio >= 0.5
    && ratio <= 1.8
    && width >= 9
    && height >= 9
    && density > 0.16
    && pixels.length > 60
    && prominentRows >= 4
    && prominentColumns >= 4
  ) {
    return "#";
  }

  if (ratio >= 0.48 && ratio <= 1.65 && height > 9) {
    const centerDelta = shape.topCenter - shape.bottomCenter;
    if (shape.topWidth < shape.bottomWidth * 0.65 && Math.abs(centerDelta) < 4) {
      return "^";
    }
    if (centerDelta > 0) {
      return "\\";
    }
    return "/";
  }

  if (ratio >= 0.5 && ratio <= 1.6 && density > 0.12 && pixels.length > 60) {
    return "#";
  }

  return undefined;
}

function identifySymbol(component) {
  return identifySymbolShape(getSymbolShape(component));
}

async function buildSymbolPixelIndex() {
  const processed = new Set();
  const pixelsByNote = new Map(
    [...availableNotes].map((note) => [note, new Set()]),
  );
  const height = imageData.height * 0.9;

  for (let y = 0; y < height; y += 1) {
    if (y > 0 && y % 16 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    for (let x = 0; x < imageData.width; x += 1) {
      const seed = y * imageData.width + x;
      if (processed.has(seed) || !isInk(x, y)) {
        continue;
      }

      const component = readComponent(seed);
      const shape = getSymbolShape(component);
      for (const part of shape.components) {
        for (const pixel of part.pixels) {
          processed.add(pixel);
        }
      }

      const symbol = identifySymbolShape(shape);
      const note = notasPorSimbolo[symbol];
      if (!note) {
        continue;
      }

      const notePixels = pixelsByNote.get(note);
      for (const pixel of shape.pixels) {
        notePixels.add(pixel);
      }
    }
  }

  symbolPixelsByNote = new Map(
    [...pixelsByNote].map(([note, pixels]) => [note, [...pixels]]),
  );
}

async function renderKeyboardHighlights() {
  if (!imageData) {
    return;
  }

  keyboardContext.clearRect(0, 0, imageData.width, imageData.height);
  if (!activeKeyboardNotes.size) {
    return;
  }

  if (!symbolPixelsByNote) {
    if (!symbolPixelIndexPromise) {
      symbolPixelIndexPromise = buildSymbolPixelIndex().catch((error) => {
        symbolPixelIndexPromise = undefined;
        throw error;
      });
    }

    try {
      await symbolPixelIndexPromise;
    } catch (error) {
      console.error("No se pudieron preparar los resaltados del teclado.", error);
      return;
    }
  }

  keyboardContext.clearRect(0, 0, imageData.width, imageData.height);
  if (!activeKeyboardNotes.size) {
    return;
  }

  const activePixelGroups = [...activeKeyboardNotes]
    .map((note) => symbolPixelsByNote.get(note) ?? []);
  let left = imageData.width;
  let top = imageData.height;
  let right = 0;
  let bottom = 0;

  for (const pixels of activePixelGroups) {
    for (const pixel of pixels) {
      const x = pixel % imageData.width;
      const y = Math.floor(pixel / imageData.width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }

  if (left > right || top > bottom) {
    return;
  }

  const output = keyboardContext.createImageData(right - left + 1, bottom - top + 1);
  const outputWidth = output.width;

  for (const pixels of activePixelGroups) {
    for (const pixel of pixels) {
      const x = pixel % imageData.width;
      const y = Math.floor(pixel / imageData.width);
      const sourceIndex = pixel * 4;
      const outputIndex = ((y - top) * outputWidth + x - left) * 4;
      output.data[outputIndex] = 0;
      output.data[outputIndex + 1] = 0;
      output.data[outputIndex + 2] = 238;
      output.data[outputIndex + 3] = Math.max(
        output.data[outputIndex + 3],
        255 - imageData.data[sourceIndex],
      );
    }
  }

  keyboardContext.putImageData(output, left, top);
}

function isHashSymbol(component) {
  const centerX = (component.left + component.right) / 2;
  const centerY = (component.top + component.bottom) / 2;
  const width = component.right - component.left + 1;
  const height = component.bottom - component.top + 1;
  const ratio = width / height;

  return centerX >= imageData.width * 0.43
    && centerX <= imageData.width * 0.51
    && centerY >= imageData.height * 0.45
    && centerY <= imageData.height * 0.52
    && width >= 8
    && width <= 64
    && height >= 8
    && height <= 52
    && ratio >= 0.3
    && ratio <= 1.8;
}

function showHashEffect(component) {
  clickEffects.replaceChildren();
  const centerX = (component.left + component.right) / 2;
  const centerY = (component.top + component.bottom) / 2;
  const stars = [
    [-22, -15, -5, -8],
    [0, -23, 0, -10],
    [22, -14, 5, -7],
    [-22, 14, -5, 7],
    [0, 23, 0, 10],
    [22, 14, 5, 7],
  ];

  for (const [offsetX, offsetY, driftX, driftY] of stars) {
    const star = document.createElement("span");
    star.className = "click-star";
    star.textContent = "*";
    star.style.left = `${((centerX + offsetX) / imageData.width) * 100}%`;
    star.style.top = `${((centerY + offsetY) / imageData.height) * 100}%`;
    star.style.setProperty("--drift-x", `${driftX}px`);
    star.style.setProperty("--drift-y", `${driftY}px`);
    star.addEventListener("animationend", () => star.remove(), { once: true });
    clickEffects.append(star);
  }
}

function matchingFragments(component, radius = 24) {
  const width = imageData.width;
  const minX = Math.max(0, component.left - 2);
  const maxX = Math.min(width - 1, component.right + 2);
  const minY = Math.max(0, component.top - radius);
  const maxY = Math.min(imageData.height - 1, component.bottom + radius);
  const fragments = [];
  const visited = new Set(component.pixels);

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const pixel = y * width + x;
      if (isInk(x, y) && !visited.has(pixel)) {
        const fragment = readComponent(pixel);
        for (const fragmentPixel of fragment.pixels) {
          visited.add(fragmentPixel);
        }
        fragments.push(fragment);
      }
    }
  }

  return fragments.filter((fragment) => {
    const overlap = Math.min(component.right, fragment.right)
      - Math.max(component.left, fragment.left) + 1;
    const smallerWidth = Math.min(
      component.right - component.left + 1,
      fragment.right - fragment.left + 1,
    );
    const sameColumn = overlap / smallerWidth >= 0.8;
    const gap = Math.max(
      0,
      Math.max(component.top - fragment.bottom, fragment.top - component.bottom) - 1,
    );

    return sameColumn && gap <= radius
      && (smallerWidth > 8 || gap <= 10);
  });
}

function setHoveredSymbol(seed) {
  const component = readComponent(seed);
  const fragments = matchingFragments(component);
  hoveredPixels = component.pixels;
  hoveredBounds = {
    left: component.left,
    right: component.right,
    top: component.top,
    bottom: component.bottom,
  };

  for (const fragment of fragments) {
    for (const pixel of fragment.pixels) {
      hoveredPixels.push(pixel);
    }

    hoveredBounds.left = Math.min(hoveredBounds.left, fragment.left);
    hoveredBounds.right = Math.max(hoveredBounds.right, fragment.right);
    hoveredBounds.top = Math.min(hoveredBounds.top, fragment.top);
    hoveredBounds.bottom = Math.max(hoveredBounds.bottom, fragment.bottom);
  }

  const bounds = hoveredBounds;
  const pixels = context.createImageData(
    bounds.right - bounds.left + 1,
    bounds.bottom - bounds.top + 1,
  );
  const overlayWidth = pixels.width;

  for (const pixel of hoveredPixels) {
    const x = pixel % imageData.width;
    const y = Math.floor(pixel / imageData.width);
    const sourceIndex = pixel * 4;
    const gray = imageData.data[sourceIndex];
    const targetIndex = ((y - bounds.top) * overlayWidth + x - bounds.left) * 4;
    pixels.data[targetIndex] = 0;
    pixels.data[targetIndex + 1] = 0;
    pixels.data[targetIndex + 2] = 238;
    pixels.data[targetIndex + 3] = 255 - gray;
  }

  context.putImageData(pixels, bounds.left, bounds.top);
}

function clearHoveredSymbol() {
  if (!hoveredBounds) {
    return;
  }

  overlay.classList.remove("is-hovering");
  clearTimeout(clearTimer);
  fadingBounds = hoveredBounds;
  hoveredPixels = [];
  hoveredBounds = undefined;
  clearTimer = setTimeout(() => {
    context.clearRect(
      fadingBounds.left,
      fadingBounds.top,
      fadingBounds.right - fadingBounds.left + 1,
      fadingBounds.bottom - fadingBounds.top + 1,
    );
    fadingBounds = undefined;
  }, 130);
}

overlay.addEventListener("pointermove", (event) => {
  if (!imageData || event.pointerType === "touch") {
    return;
  }

  const rect = overlay.getBoundingClientRect();
  const scaleX = imageData.width / rect.width;
  const scaleY = imageData.height / rect.height;
  const x = Math.floor((event.clientX - rect.left) * scaleX);
  const y = Math.floor((event.clientY - rect.top) * scaleY);
  const seed = findNearestInk(x, y, Math.ceil(5 * Math.max(scaleX, scaleY)));

  if (seed === undefined) {
    clearHoveredSymbol();
    return;
  }

  if (hoveredPixels.includes(seed)) {
    return;
  }

  const previousBounds = hoveredBounds;
  clearHoveredSymbol();
  clearTimeout(clearTimer);
  if (fadingBounds) {
    context.clearRect(
      fadingBounds.left,
      fadingBounds.top,
      fadingBounds.right - fadingBounds.left + 1,
      fadingBounds.bottom - fadingBounds.top + 1,
    );
    fadingBounds = undefined;
  } else if (previousBounds) {
    context.clearRect(
      previousBounds.left,
      previousBounds.top,
      previousBounds.right - previousBounds.left + 1,
      previousBounds.bottom - previousBounds.top + 1,
    );
  }
  setHoveredSymbol(seed);
  overlay.classList.add("is-hovering");
});

overlay.addEventListener("pointerdown", (event) => {
  if (!imageData || event.pointerType !== "touch") {
    return;
  }

  const rect = overlay.getBoundingClientRect();
  const scaleX = imageData.width / rect.width;
  const scaleY = imageData.height / rect.height;
  const x = Math.floor((event.clientX - rect.left) * scaleX);
  const y = Math.floor((event.clientY - rect.top) * scaleY);
  const seed = findNearestInk(x, y, Math.ceil(5 * Math.max(scaleX, scaleY)));

  if (seed === undefined) {
    clearHoveredSymbol();
    return;
  }

  if (hoveredPixels.includes(seed)) {
    return;
  }

  const previousBounds = hoveredBounds;
  clearHoveredSymbol();
  clearTimeout(clearTimer);
  if (fadingBounds) {
    context.clearRect(
      fadingBounds.left,
      fadingBounds.top,
      fadingBounds.right - fadingBounds.left + 1,
      fadingBounds.bottom - fadingBounds.top + 1,
    );
    fadingBounds = undefined;
  } else if (previousBounds) {
    context.clearRect(
      previousBounds.left,
      previousBounds.top,
      previousBounds.right - previousBounds.left + 1,
      previousBounds.bottom - previousBounds.top + 1,
    );
  }
  setHoveredSymbol(seed);
  overlay.classList.add("is-hovering");
});

overlay.addEventListener("pointerleave", (event) => {
  if (event.pointerType !== "touch") {
    clearHoveredSymbol();
  }
});

overlay.addEventListener("click", (event) => {
  if (!imageData) {
    return;
  }

  const rect = overlay.getBoundingClientRect();
  const scaleX = imageData.width / rect.width;
  const scaleY = imageData.height / rect.height;
  const x = Math.floor((event.clientX - rect.left) * scaleX);
  const y = Math.floor((event.clientY - rect.top) * scaleY);
  const seed = findNearestInk(x, y, Math.ceil(2 * Math.max(scaleX, scaleY)));

  if (seed === undefined) {
    return;
  }

  if (y >= imageData.height * 0.9) {
    return;
  }

  const component = readComponent(seed);
  const symbol = identifySymbol(component);
  const note = notasPorSimbolo[symbol];
  if (note) {
    playNote(note).catch((error) => {
      console.error(`No se pudo reproducir la nota del símbolo ${symbol}.`, error);
    });
  }

  if (isHashSymbol(component)) {
    showHashEffect(component);
  }
});
