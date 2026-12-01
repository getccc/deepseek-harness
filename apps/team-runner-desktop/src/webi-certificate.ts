/** TLS identity for a WebI sign-in opened at a deployment-configured IP address. */
import type { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { isIP } from 'node:net'
import { connect } from 'node:tls'
import { CERTIFICATE_VERDICT, certificateBody, type CertificateVerdict } from './control-plane-certificate.ts'

/** Chromium's decision and the leaf certificate presented to this login partition. */
export type WebiCertificateCheck = (request: {
  hostname: string
  errorCode: number
  verificationResult: string
  certificate: { data: string }
}) => CertificateVerdict

function unbracket(host: string): string {
  return host.replace(/^\[|\]$/gu, '')
}

/**
 * Check the optional service identity supplied by the authenticated local Runner.
 * @param origin - canonical login origin.
 * @param name - expected DNS identity of the WebI certificate.
 * @returns whether the login host is an IP and the identity is a literal DNS name.
 */
export function isWebiIpIdentity(origin: URL, name: unknown): name is string {
  return isIP(unbracket(origin.hostname)) !== 0 && typeof name === 'string' && name.length <= 253
    && isIP(name) === 0 && name.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/iu.test(label))
}

/**
 * Bind the Chromium connection to the same leaf authenticated for the WebI service.
 * @param origin - IP login origin, including the WebI port.
 * @param peer - leaf from the verified TLS connection.
 * @returns a certificate decision scoped to this IP and this login partition.
 */
export function webiCertificateCheck(origin: URL, peer: X509Certificate): WebiCertificateCheck {
  const address = unbracket(origin.hostname)
  const leaf = peer.raw.toString('base64')
  const start = peer.validFromDate.getTime()
  const end = peer.validToDate.getTime()
  return (request) => {
    if (request.hostname !== origin.host && unbracket(request.hostname) !== address) return CERTIFICATE_VERDICT.chromium
    const now = Date.now()
    if (now < start || now >= end || certificateBody(request.certificate.data) !== leaf) return CERTIFICATE_VERDICT.reject
    if (request.errorCode === 0) return CERTIFICATE_VERDICT.chromium
    return request.errorCode === -200 && request.verificationResult === 'net::ERR_CERT_COMMON_NAME_INVALID'
      ? CERTIFICATE_VERDICT.accept : CERTIFICATE_VERDICT.reject
  }
}

/**
 * Verify the TLS chain and configured DNS identity by connecting directly to the IP.
 * @param origin - IP login origin from the local Runner.
 * @param serverName - expected DNS name from the organization's WebI configuration.
 * @param signal - sign-in lifetime.
 * @returns the certificate check for the isolated window and its API requests.
 */
export async function verifyWebiPeer(origin: URL, serverName: string, signal: AbortSignal): Promise<WebiCertificateCheck> {
  signal.throwIfAborted()
  const address = unbracket(origin.hostname)
  const socket = connect({
    host: address, port: Number(origin.port || 443), servername: serverName, rejectUnauthorized: true,
  })
  try {
    await once(socket, 'secureConnect', { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) })
    const peer = socket.getPeerX509Certificate()
    if (!socket.authorized || !peer) throw new Error('WebI did not present a verified certificate')
    return webiCertificateCheck(origin, peer)
  } finally {
    socket.destroy()
  }
}
