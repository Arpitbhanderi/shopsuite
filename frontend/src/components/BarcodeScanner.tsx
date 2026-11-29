import { useEffect, useRef, useState } from 'react';
import { Modal } from './ShopUI';
import { createScanFeedback } from '../services/scanFeedback';

export default function BarcodeScanner({ onScan, onClose }: { onScan: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [manual, setManual] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [format, setFormat] = useState<'both' | 'barcode' | 'qr'>('both');
  const android = (window as unknown as { ShopSuiteAndroid?: { openCameraSettings?: () => void } }).ShopSuiteAndroid;
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  useEffect(() => {
    setError('');
    const feedback = createScanFeedback();
    let active = true,
      scanned = false;
    let stream: MediaStream | undefined;
    let controls: { stop: () => void } | undefined;
    void (async () => {
      try {
        if (!window.isSecureContext) throw new Error('Open the shop using its HTTPS address to enable the camera.');
        if (!navigator.mediaDevices?.getUserMedia)
          throw new Error('Camera access is unavailable. Update Android System WebView and reopen the app.');
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        const barcodeFormats = [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.CODE_93,
          BarcodeFormat.ITF,
          BarcodeFormat.CODABAR,
          BarcodeFormat.RSS_14,
        ];
        const hints = new Map();
        hints.set(
          DecodeHintType.POSSIBLE_FORMATS,
          format === 'qr'
            ? [BarcodeFormat.QR_CODE]
            : format === 'barcode'
              ? barcodeFormats
              : [...barcodeFormats, BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX],
        );
        // Scan more rows to read small or off-centre product labels.
        hints.set(DecodeHintType.TRY_HARDER, true);
        class ProductCodeReader extends BrowserMultiFormatReader {
          private rotated = document.createElement('canvas');
          override decodeFromCanvas(canvas: HTMLCanvasElement) {
            try {
              return super.decodeFromCanvas(canvas);
            } catch (cause) {
              if (format === 'qr') throw cause;
              // Rotate the pixels and dimensions together for sideways barcodes.
              // The library's luminance rotation can retain the original dimensions.
              this.rotated.width = canvas.height;
              this.rotated.height = canvas.width;
              const context = this.rotated.getContext('2d', { willReadFrequently: true });
              if (!context) throw cause;
              context.translate(0, canvas.width);
              context.rotate(-Math.PI / 2);
              context.drawImage(canvas, 0, 0);
              return super.decodeFromCanvas(this.rotated);
            }
          }
        }
        if (!active) return;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const track = stream.getVideoTracks()[0];
        const capabilities = track?.getCapabilities?.() as
          (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
        if (capabilities?.focusMode?.includes('continuous')) {
          try {
            await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
          } catch {
            /* Some cameras report autofocus but reject changing it. */
          }
        }
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        controls = await new ProductCodeReader(hints, {
          delayBetweenScanAttempts: 150,
          delayBetweenScanSuccess: 300,
        }).decodeFromStream(stream, video.current!, (result, _error, scanner) => {
          if (active && !scanned && result) {
            scanned = true;
            feedback.play();
            scanner.stop();
            onScanRef.current(result.getText());
          }
        });
        if (!active || scanned) controls.stop();
      } catch (cause) {
        controls?.stop();
        stream?.getTracks().forEach((track) => track.stop());
        if (active) {
          const name = cause instanceof Error ? cause.name : '';
          setError(
            name === 'NotAllowedError' || name === 'SecurityError'
              ? 'Camera access is blocked. Allow Camera in Settings > Apps > ShopSuite > Permissions, check that your phone’s Camera access switch is on, then tap Retry camera.'
              : name === 'NotReadableError'
                ? 'The camera is busy or disabled. Close other camera apps, check your phone’s Camera access switch, then tap Retry camera.'
                : name === 'NotFoundError'
                  ? 'No camera was found. Enter the barcode manually.'
                  : `Camera could not open. ${cause instanceof Error ? cause.message : 'Try again or enter the barcode manually.'}`,
          );
        }
      }
    })();
    return () => {
      active = false;
      controls?.stop();
      stream?.getTracks().forEach((track) => track.stop());
      feedback.dispose();
    };
  }, [attempt, format]);
  return (
    <Modal title="Scan barcode or QR code" onClose={onClose}>
      <label className="shop-field mb-3">
        <span>Code type</span>
        <select
          aria-label="Code type"
          value={format}
          onChange={(event) => setFormat(event.target.value as typeof format)}
        >
          <option value="both">Barcodes and QR codes</option>
          <option value="barcode">Barcodes only</option>
          <option value="qr">QR codes only</option>
        </select>
      </label>
      <p className="mb-3">
        Point the rear camera at the code. For barcodes, hold the bars upright and keep the entire width plus the blank
        space on both ends in view. Move back slightly until the label is sharp. If a label has both codes, select
        Barcodes only to read the product barcode.
      </p>
      <video ref={video} muted playsInline autoPlay className="barcode-preview" />
      {error && (
        <>
          <p role="alert" className="text-red-700 my-3">
            {error}
          </p>
          <div className="flex gap-3 mb-3">
            <button className="shop-secondary" onClick={() => setAttempt((value) => value + 1)}>
              Retry camera
            </button>
            {android?.openCameraSettings && (
              <button className="shop-secondary" onClick={() => android.openCameraSettings?.()}>
                Camera permissions
              </button>
            )}
          </div>
        </>
      )}
      <label className="shop-field">
        <span>Enter barcode manually</span>
        <input value={manual} onChange={(event) => setManual(event.target.value)} />
      </label>
      <footer className="shop-modal-footer">
        <button className="shop-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="shop-primary" disabled={!manual.trim()} onClick={() => onScan(manual.trim())}>
          Use barcode
        </button>
      </footer>
    </Modal>
  );
}
