// @vitest-environment jsdom
/** PDF controls and stale-completion guards with real tab view state and controlled document loads. */
import { useMemo } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { PdfDocument } from '../src/client/pdf/document.ts'
import type { renderPdfPage } from '../src/client/pdf/document.ts'
type openPdf = (data: Uint8Array<ArrayBuffer>, signal: AbortSignal) => import('../src/client/pdf/document.ts').PdfSession

const engine = vi.hoisted(() => ({ open: vi.fn<openPdf>(), render: vi.fn<typeof renderPdfPage>() }))
const overlay = vi.hoisted(() => ({ create: vi.fn(), render: vi.fn(), cancel: vi.fn() }))
vi.mock('../src/client/pdf/text.ts', () => ({ pdfTextRenderer: (host: HTMLDivElement) => { overlay.create(host); return overlay.render } }))
vi.mock('../src/client/pdf/runtime.ts', () => ({ openPdf: engine.open }))
vi.mock('../src/client/pdf/document.ts', () => ({ renderPdfPage: engine.render }))
import { PdfView, type PdfViewProps } from '../src/client/pdf/PassageView.tsx'
import { en } from '../src/client/pdf/locales.ts'
import { LoadingIndicator } from '../src/client/LoadingIndicator.tsx'
import { ZoomViewport, zoomSurfaceClass } from '../src/client/zoom/ZoomViewport.tsx'

const loads: Array<{
  deferred: ReturnType<typeof Promise.withResolvers<PdfDocument>>
  dispose: ReturnType<typeof vi.fn>
}> = []

beforeEach(() => {
  // Keep the 100px fixture pages at actual size inside the document gutters.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(124)
  const context: Pick<CanvasRenderingContext2D, 'drawImage'> = { drawImage: () => {} }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D)
  loads.length = 0
  engine.open.mockReset().mockImplementation(() => {
    const deferred = Promise.withResolvers<PdfDocument>()
    const dispose = vi.fn(async () => {})
    loads.push({ deferred, dispose })
    return { document: deferred.promise, dispose }
  })
  engine.render.mockReset().mockImplementation(async (_document, _page, canvas, _signal, ratio) => {
    canvas.width = canvas.height = 100 * ratio
    return { width: 100, height: 100 }
  })
  overlay.create.mockReset()
  overlay.render.mockReset()
  overlay.cancel.mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

class IntersectionObserverStub {
  static instances: IntersectionObserverStub[] = []
  readonly root = null
  readonly rootMargin = '0px'
  readonly thresholds = [0]
  readonly scrollMargin = '0px'
  readonly delay = 0
  readonly trackVisibility = false
  readonly observed = new Set<Element>()
  disconnected = false

  constructor(private readonly callback: IntersectionObserverCallback) {
    IntersectionObserverStub.instances.push(this)
  }

  observe(element: Element): void { this.observed.add(element) }
  unobserve(element: Element): void { this.observed.delete(element) }
  disconnect(): void { this.disconnected = true; this.observed.clear() }
  takeRecords(): IntersectionObserverEntry[] { return [] }
  intersect(element: Element, isIntersecting: boolean): void {
    this.callback([{ target: element, isIntersecting } as IntersectionObserverEntry], this)
  }
}

const documentOf = (numPages = 3): PdfDocument => ({ numPages, getPage: vi.fn() })

describe('PDF view', () => {
  const t: PdfViewProps['t'] = makeTranslate(en)
  function View({ data = 'one' }: { readonly data?: string }) {
    const bytes = useMemo(() => new TextEncoder().encode(data), [data])
    return <PdfView matched={bytes} t={t} loading={<LoadingIndicator label={en.loading} />}
      ZoomViewport={ZoomViewport} zoomSurfaceClass={zoomSurfaceClass} />
  }

  it('reads the claimed bytes and draws the pages as one zoomable sequence, starting from the first', async () => {
    IntersectionObserverStub.instances = []
    vi.stubGlobal('IntersectionObserver', IntersectionObserverStub)
    const view = render(<View />)
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Rendering document...')
    expect(new TextDecoder().decode(engine.open.mock.calls[0]![0])).toBe('one')
    await act(async () => { loads[0]!.deferred.resolve(documentOf(2)) })
    expect(engine.render.mock.calls.map(([, page]) => page)).toEqual([1])
    const second = view.container.querySelector('[data-pdf-page="2"]') as HTMLElement
    const observer = IntersectionObserverStub.instances.find(instance => instance.observed.has(second))!
    await act(async () => { observer.intersect(second, true) })
    expect(screen.getAllByRole('img').map(image => image.getAttribute('aria-label'))).toEqual(['PDF page 1', 'PDF page 2'])
    expect(screen.getByRole('toolbar', { name: 'Zoom controls' })).toBeTruthy()
  })

  it('releases the document and aborts page renders when the view unmounts', async () => {
    const view = render(<View />)
    await act(async () => { loads[0]!.deferred.resolve(documentOf(1)) })
    const [, , , signal] = engine.render.mock.calls[0]!
    view.unmount()
    expect(loads[0]!.dispose).toHaveBeenCalledOnce()
    expect(signal.aborted).toBe(true)
    expect(engine.open.mock.calls[0]![1].aborted).toBe(true)
  })
})
