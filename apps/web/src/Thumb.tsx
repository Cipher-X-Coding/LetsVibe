import { useEffect, useState } from 'react';
import { api } from './api';

type Images = Record<string, string>;

/** The pictures of the shown stores; none until the plugin has sent them. */
export function useImages(path: string) {
  const [images, setImages] = useState<Images>({});
  useEffect(() => {
    let current = true;
    setImages({});
    api<Images>(`${path}/images`).then((found) => { if (current) setImages(found); }).catch(() => {});
    return () => { current = false; };
  }, [path]);
  /** By a row's key: `[store:]product[:variation]`, with `/` also accepted before the variation. */
  return (key: string) => {
    if (!Object.keys(images).length) return null;
    const own = key.replace('/', ':');
    // With one store on screen some keys leave it out.
    const full = /^[0-9a-f-]{36}:/.test(own) ? own : `${path.split('/').pop()}:${own}`;
    return <Thumb src={images[full] ?? images[full.split(':').slice(0, 2).join(':')]} />;
  };
}

/** A small picture, or an empty square of its size so rows stay in line. */
function Thumb({ src }: { src?: string }) {
  const [broken, setBroken] = useState('');
  return src && broken !== src
    ? <img className="thumb no-print" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(src)} />
    : <span className="thumb no-print" aria-hidden="true" />;
}
