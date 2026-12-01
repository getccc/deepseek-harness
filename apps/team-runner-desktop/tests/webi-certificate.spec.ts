import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { CERTIFICATE_VERDICT as verdict } from '../src/control-plane-certificate.ts'
import { isWebiIpIdentity, webiCertificateCheck } from '../src/webi-certificate.ts'

const pem = readFileSync(new URL('./fixtures/control-plane-server.pem', import.meta.url), 'utf8')
const other = readFileSync(new URL('./fixtures/unrelated-authority.pem', import.meta.url), 'utf8')
const peer = new X509Certificate(pem)

describe('WebI IP certificate verification', () => {
  it('allows only the verified leaf for the IP when Chromium reports a name mismatch', () => {
    const site = new URL('https://192.0.2.53:8443')
    const check = webiCertificateCheck(site, peer)
    const request = { hostname: site.hostname, errorCode: -200, verificationResult: 'net::ERR_CERT_COMMON_NAME_INVALID', certificate: { data: pem } }
    const now = vi.spyOn(Date, 'now').mockReturnValue(peer.validFromDate.getTime())
    try {
      expect(check(request)).toBe(verdict.accept)
      expect(check({ ...request, hostname: site.host })).toBe(verdict.accept)
      expect(check({ ...request, hostname: 'sso.example.test' })).toBe(verdict.chromium)
      expect(check({ ...request, errorCode: -202, verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID' })).toBe(verdict.reject)
      expect(check({ ...request, certificate: { data: other } })).toBe(verdict.reject)
      expect(check({ ...request, errorCode: 0, certificate: { data: other } })).toBe(verdict.reject)
      expect(check({ ...request, errorCode: 0 })).toBe(verdict.chromium)
      now.mockReturnValue(peer.validToDate.getTime())
      expect(check(request)).toBe(verdict.reject)
    } finally {
      now.mockRestore()
    }
  })
  it('accepts a DNS service identity with an IPv4 or IPv6 login origin', () => {
    for (const ip of ['192.0.2.53', '[2001:db8::53]']) {
      const site = new URL('https://' + ip)
      expect(isWebiIpIdentity(site, 'webi.example.test')).toBe(true)
      for (const name of ['192.0.2.90', '', '*.test', 'bi.test/path', 'bad..test']) expect(isWebiIpIdentity(site, name)).toBe(false)
    }
  })
})
