/** Standalone modal for consumers of the single-document API. */
import { useEffect } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { DocumentPreview, type DocumentPreviewProps } from './DocumentPreview.tsx'
export { prepareDocument, type PreparedDocument } from './DocumentPreview.tsx'

/** The caller controls dismissal of the standalone preview. */
export interface DocumentDrawerProps extends DocumentPreviewProps {
  readonly closing: boolean
  readonly close: () => void
  readonly closed: () => void
}

/**
 * Present a single document outside the knowledge browser.
 * @param props - Document reads and dismissal callbacks.
 * @returns The standalone preview, or nothing after dismissal.
 */
export function DocumentDrawer({ closing, close, closed, ...props }: DocumentDrawerProps) {
  useEffect(() => { if (closing) closed() }, [closing, closed])
  return <Modal open={!closing} onClose={close} title={props.title} closeLabel={props.t('drawer.close')}>
    <DocumentPreview {...props} />
  </Modal>
}
