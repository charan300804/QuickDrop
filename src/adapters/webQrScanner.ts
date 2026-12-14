/** Minimal full-screen camera overlay that resolves with the first QR code found. */
export function scanWithCamera(detector: { detect(src: CanvasImageSource): Promise<Array<{ rawValue: string }>> }): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Scan pairing QR code');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px';
    const video = document.createElement('video');
    video.setAttribute('playsinline', 'true');
    video.muted = true;
    video.style.cssText = 'max-width:100%;max-height:75vh;border-radius:16px';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'padding:10px 24px;border-radius:999px;background:#fff;color:#000;font-weight:600';
    overlay.append(video, cancel);
    document.body.appendChild(overlay);

    let stream: MediaStream | null = null;
    let stopped = false;
    const finish = (value: string | null) => {
      if (stopped) return;
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
      overlay.remove();
      resolve(value);
    };
    cancel.onclick = () => finish(null);

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' } })
      .then(async (s) => {
        stream = s;
        video.srcObject = s;
        await video.play();
        const tick = async () => {
          if (stopped) return;
          try {
            const codes = await detector.detect(video);
            if (codes[0]?.rawValue) return finish(codes[0].rawValue);
          } catch { /* keep scanning */ }
          requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => finish(null));
  });
}
