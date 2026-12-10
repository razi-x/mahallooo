function createQrScanner(video, onCode, onError) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let active = true;
  let stream;
  let frame;
  let lastRead = 0;
  let lastCode;
  let reading = false;
  let detector;
  if (typeof BarcodeDetector === 'function') {
    try { detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch {}
  }

  function decodePixels(source, x, y, width, height, maxSize) {
    if (!context || typeof jsQR !== 'function' || !width || !height) return;
    const scale = Math.min(1, maxSize / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(pixels.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' })?.data;
  }

  async function read(source, width, height, photo = false) {
    if (!width || !height) return;
    if (detector) {
      try {
        const codes = await detector.detect(source);
        const match = codes.find(code => code.rawValue.startsWith('mahallu-food:v1:'));
        if (match) return match.rawValue;
      } catch { detector = undefined; }
    }
    const side = Math.floor(Math.min(width, height) * .8);
    return (!photo && decodePixels(source, (width - side) / 2, (height - side) / 2, side, side, 960)) ||
      decodePixels(source, 0, 0, width, height, photo ? 1600 : 960) ||
      (photo && decodePixels(source, (width - side) / 2, (height - side) / 2, side, side, 1200));
  }

  function stop() {
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    video.srcObject = null;
    video.hidden = true;
  }

  async function requestCamera() {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
    } catch (error) {
      if (!['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error;
      return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
  }

  async function loop(now) {
    if (!active || !stream) return;
    if (!reading && now - lastRead >= 250 && video.readyState >= 2) {
      lastRead = now;
      reading = true;
      try {
        const code = await read(video, video.videoWidth, video.videoHeight);
        if (active && code && code !== lastCode && await onCode(code) !== false) lastCode = code;
      } catch {
        if (active) { stop(); onError('scanCameraError'); }
        return;
      } finally {
        reading = false;
      }
    }
    if (active && stream) frame = requestAnimationFrame(loop);
  }

  return {
    reset() { lastCode = undefined; },
    close() { active = false; stop(); },
    async start() {
      if (stream) return true;
      if (!window.isSecureContext) { onError('scanHttps'); return false; }
      const policy = document.permissionsPolicy || document.featurePolicy;
      if (policy?.allowsFeature?.('camera') === false) { onError('scanCameraBlocked'); return false; }
      if (!navigator.mediaDevices?.getUserMedia || (!detector && (!context || typeof jsQR !== 'function'))) {
        onError('scanCameraError');
        return false;
      }
      try {
        const media = await requestCamera();
        if (!active) { media.getTracks().forEach(track => track.stop()); return false; }
        stream = media;
        video.muted = true;
        video.playsInline = true;
        video.srcObject = media;
        video.hidden = false;
        await video.play();
        if (!active) return false;
        frame = requestAnimationFrame(loop);
        return true;
      } catch (error) {
        stop();
        if (active) {
          const reason = { NotAllowedError: 'scanCameraDenied', NotReadableError: 'scanCameraBusy', NotFoundError: 'scanCameraMissing' }[error.name];
          onError(reason || 'scanCameraError');
        }
        return false;
      }
    },
    async scanFile(file) {
      if (!file || file.size > 12_000_000) { onError('scanImageError'); return; }
      const url = URL.createObjectURL(file);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        if (!active) return;
        const code = await read(image, image.naturalWidth, image.naturalHeight, true);
        if (!active) return;
        if (code) await onCode(code);
        else onError('scanImageError');
      } catch {
        if (active) onError('scanImageError');
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  };
}
