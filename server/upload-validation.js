const signatures = {
  'application/pdf': b => b.subarray(0,5).toString('ascii') === '%PDF-',
  'image/jpeg': b => b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255,
  'image/jpg': b => b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255,
  'image/png': b => b.length >= 8 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
  'image/webp': b => b.length >= 12 && b.subarray(0,4).toString('ascii') === 'RIFF' && b.subarray(8,12).toString('ascii') === 'WEBP',
};
export function validateBinaryDataUrl(value, allowed, maxBytes) {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(String(value));
  if (!match || !allowed.includes(match[1].toLowerCase())) throw Object.assign(new Error('Invalid upload type or encoding.'), {status:400});
  const encoded=match[2];
  if (encoded.length > Math.ceil(maxBytes / 3) * 4) throw Object.assign(new Error('Upload exceeds maximum size.'), {status:400});
  const bytes=Buffer.from(encoded,'base64');
  if (bytes.length > maxBytes || bytes.toString('base64') !== encoded) throw Object.assign(new Error('Upload exceeds maximum size or has invalid encoding.'), {status:400});
  if (!signatures[match[1].toLowerCase()]?.(bytes)) throw Object.assign(new Error('Upload content does not match the declared file type.'), {status:400});
  return bytes;
}
