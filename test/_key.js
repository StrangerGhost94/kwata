// A pretend fingerprint device for tests: makes passkeys and signs challenges the way a phone does.
const crypto = require('crypto');
const { isoCBOR } = require('@simplewebauthn/server/helpers');
const b64 = (b) => Buffer.from(b).toString('base64url'), sha = (b) => crypto.createHash('sha256').update(b).digest();
module.exports = function device(origin) {
  const rpHash = sha(new URL(origin).hostname), { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), id = crypto.randomBytes(16), jwk = publicKey.export({ format: 'jwk' });
  let count = 0;
  const client = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const head = (flags) => { const n = Buffer.alloc(4); n.writeUInt32BE(++count); return Buffer.concat([rpHash, Buffer.from([flags]), n]); };
  return {
    create(o) {
      const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x, 'base64url'))], [-3, new Uint8Array(Buffer.from(jwk.y, 'base64url'))]]));
      const auth = Buffer.concat([head(0x45), Buffer.alloc(16), Buffer.from([0, id.length]), id, Buffer.from(cose)]);
      return { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client('webauthn.create', o.challenge)), transports: ['internal'],
        attestationObject: b64(isoCBOR.encode(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(auth)]]))) } };
    },
    get(o, flags = 0x05) {   // 0x05: present and verified; 0x01: present only
      const c = client('webauthn.get', o.challenge), a = head(flags);
      return { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(c), authenticatorData: b64(a), signature: b64(crypto.sign('sha256', Buffer.concat([a, sha(c)]), privateKey)) } };
    },
  };
};
