import { Pencil } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';
import {needsDarkLogoBackground} from '../../lib/logoContrast';

export type CompanyBranding = {
  logoDataUrl?: string | null;
  shortLogoDataUrl?: string | null;
  whiteLabel?: boolean;
  updatedAt?: string | null;
};

type Variant = 'hero' | 'pill' | 'auth' | 'doc' | 'wide' | 'nav';

const DEFAULT_SIZE: Record<Variant, number> = {
  hero: 44,
  pill: 20,
  auth: 36,
  doc: 38,
  wide: 52,
  nav: 39,
};

export function companyInitials(name?: string | null): string {
  const words = String(name || '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return 'CO';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function isSafeLogoSrc(src?: string | null): boolean {
  if (!src || typeof src !== 'string') return false;
  if (/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/i.test(src.trim())) return true;
  try {
    const u = new URL(src.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function CompanyBrandMark({
  companyName,
  logoDataUrl,
  variant = 'hero',
  size,
  className = '',
  onEdit,
  editTitle = 'Customize company branding',
}: {
  companyName?: string | null;
  logoDataUrl?: string | null;
  variant?: Variant;
  size?: number;
  className?: string;
  onEdit?: () => void;
  editTitle?: string;
}) {
  const [imgErr, setImgErr] = useState(false);
  const [lightArtwork, setLightArtwork] = useState(true);
  useLayoutEffect(() => {
    setImgErr(false);
    setLightArtwork(true);
  }, [logoDataUrl]);

  const px = size || DEFAULT_SIZE[variant];
  const validImg = !imgErr && isSafeLogoSrc(logoDataUrl);
  const label = companyName ? `${companyName} logo` : 'Company logo';
  const radius = variant === 'pill' ? 5 : variant === 'hero' ? 12 : variant === 'auth' ? 10 : 9;
  const fontSize = Math.max(9, Math.round(px * 0.36));

  const core = (
    <span
      className={`co-brand-mark is-${variant} ${validImg ? 'has-img' : 'is-initials'} ${onEdit ? 'is-editable' : ''} ${className}`.trim()}
      style={{
        width: variant === 'wide' ? 200 : variant === 'nav' ? 133 : variant === 'doc' && validImg ? 128 : px,
        height: px,
        borderRadius: radius,
        fontSize,
        ...(variant === 'doc' && validImg && lightArtwork ? {backgroundColor: '#0f172a'} : {}),
      }}
      role={onEdit ? undefined : 'img'}
      aria-label={onEdit ? undefined : label}
      title={onEdit ? editTitle : companyName || 'Organization'}
    >
      {validImg ? (
        <img
          src={logoDataUrl!}
          alt={label}
          referrerPolicy="no-referrer"
          onError={() => setImgErr(true)}
          onLoad={event => {
            if (variant !== 'doc') return;
            try {
              const canvas = document.createElement('canvas');
              canvas.width = 80; canvas.height = 40;
              const context = canvas.getContext('2d', {willReadFrequently: true});
              if (!context) return;
              context.drawImage(event.currentTarget, 0, 0, canvas.width, canvas.height);
              const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
              setLightArtwork(needsDarkLogoBackground(pixels));
            } catch {
              // If pixel reads are blocked, keep light artwork visible.
              setLightArtwork(true);
            }
          }}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
            padding: variant === 'pill' ? 1 : 4,
          }}
        />
      ) : (
        <span aria-hidden="true">{companyInitials(companyName)}</span>
      )}
      {onEdit && (
        <span className="co-brand-edit-badge" aria-hidden="true">
          <Pencil size={10} strokeWidth={2.4} />
        </span>
      )}
    </span>
  );

  if (!onEdit) return core;
  return (
    <button
      type="button"
      className="co-brand-edit-btn"
      onClick={onEdit}
      title={editTitle}
      aria-label={`${editTitle} (${companyName || 'Organization'})`}
    >
      {core}
    </button>
  );
}
