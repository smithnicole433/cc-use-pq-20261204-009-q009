import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { b64, canonical, id, object, requireValue } from './shape.mjs';

export function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    pub: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    priv: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
}

export function identity(raw) {
  const bytes = b64(raw, 44);
  let key;
  try {
    key = createPublicKey({ format: 'der', type: 'spki', key: bytes });
  } catch {
    requireValue(false, 'public_key', '公钥格式不正确');
  }
  requireValue(key.asymmetricKeyType === 'ed25519' && key.export({ format: 'der', type: 'spki' }).equals(bytes),
    'public_key', '需要规范 Ed25519 公钥');
  return { key, fingerprint: createHash('sha256').update(bytes).digest('hex') };
}

function message(kind, body) {
  return Buffer.from('watershed-evidence/v1/' + kind + '\0' + canonical(body), 'utf8');
}

export function seal(priv, kind, key, body) {
  const signer = createPrivateKey({ format: 'der', type: 'pkcs8', key: b64(priv, 48) });
  requireValue(signer.asymmetricKeyType === 'ed25519', 'private_key', '署名密钥类型不正确');
  return { key, body, signature: sign(null, message(kind, body), signer).toString('base64') };
}

export function checkEnvelope(raw, kind, key, pub) {
  object(raw, ['key', 'body', 'signature']);
  requireValue(id(raw.key) === key, 'key_binding', '签名人与所登记的人不符');
  requireValue(verify(null, message(kind, raw.body), identity(pub).key, b64(raw.signature, 64)),
    'signature', '签名未覆盖该材料');
  return raw.body;
}
