'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { findAssetByScan } from '@/app/actions/asset-media';
import { Button } from '@/components/ui/bookone-ui';
import { TextField } from '@/components/ui/text-field';

type Detector = { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

/**
 * Reads asset labels with the phone camera where the browser can (BarcodeDetector: QR code and Code 128), else the tag is typed.
 * Phone camera apps also open the QR link (/a/<code>) directly. Reading only; nothing is saved.
 */
export function AssetScanner() {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const busy = useRef(false);
  const [pending, start] = useTransition();
  const [camera, setCamera] = useState<'off' | 'on' | 'unsupported'>('off');
  const [text, setText] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(() => {
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) setCamera('unsupported');
    return stop;
  }, []);

  function find(value: string) {
    const v = value.trim();
    if (!v) return setMessage('Type the tag on the label, for example AST-000004.');
    setMessage(null);
    start(async () => {
      const hit = await findAssetByScan(v).catch(() => null);
      if (!hit) {
        busy.current = false;
        return setMessage(`Nothing in this company matches “${v.length > 40 ? `${v.slice(0, 40)}…` : v}”.`);
      }
      stop();
      router.push(`/assets/${hit.assetId}${hit.retired ? '?label=replaced' : ''}`);
    });
  }

  async function startCamera() {
    setMessage(null);
    try {
      const Klass = (window as unknown as { BarcodeDetector: DetectorClass }).BarcodeDetector;
      const supported = (await Klass.getSupportedFormats?.()) ?? ['qr_code', 'code_128'];
      const detector = new Klass({ formats: ['qr_code', 'code_128'].filter((f) => supported.includes(f)) });
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      const v = video.current!;
      v.srcObject = stream.current;
      await v.play();
      setCamera('on');
      const tick = async () => {
        if (!stream.current) return;
        if (!busy.current && v.readyState >= 2) {
          const [code] = await detector.detect(v).catch(() => []);
          if (code?.rawValue) {
            busy.current = true;
            find(code.rawValue);
          }
        }
        window.setTimeout(() => void tick(), 250);
      };
      void tick();
    } catch {
      stop();
      setCamera('off');
      setMessage('The camera could not be opened. Allow the camera for this site, or type the tag.');
    }
  }

  return (
    <div className="asset-scan">
      {camera === 'unsupported' ? (
        <p className="asset-muted">This browser cannot read labels itself. Scan the QR code with the phone&apos;s camera app, or type the tag below.</p>
      ) : (
        <>
          <video ref={video} className="asset-scan-video" playsInline muted hidden={camera !== 'on'} aria-label="Camera" />
          {camera === 'off' ? (
            <div>
              <Button type="button" variant="primary" onClick={() => void startCamera()}>
                Start camera
              </Button>
            </div>
          ) : (
            <p className="asset-muted">Hold the label in the square. It opens the asset when it reads it.</p>
          )}
        </>
      )}
      <form
        className="asset-scan-form"
        onSubmit={(e) => {
          e.preventDefault();
          find(text);
        }}
      >
        <TextField id="asset-scan-text" label="Tag or label code" value={text} onChange={(e) => setText(e.target.value)} placeholder="AST-000004" autoCapitalize="characters" autoComplete="off" />
        <Button type="submit" variant="secondary" disabled={pending}>
          Find
        </Button>
      </form>
      {message ? (
        <p className="field-error" role="alert">
          {message}
        </p>
      ) : null}
    </div>
  );
}
