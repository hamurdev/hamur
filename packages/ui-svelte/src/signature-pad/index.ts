export * as SignaturePad from './parts/index.parts'
export type {
  SignaturePadRootProps,
  SignaturePadRootState,
  SignaturePadRootActions,
  SignaturePadRootChangeEventReason,
  SignaturePadRootChangeEventDetails,
  SignaturePadRootLabels,
  SignaturePadControlProps,
  SignaturePadControlState,
  SignaturePadStrokesProps,
  SignaturePadStrokesState,
  SignaturePadGuideProps,
  SignaturePadGuideState,
  SignaturePadClearProps,
  SignaturePadClearState,
  SignaturePadUndoProps,
  SignaturePadUndoState,
  SignaturePadRedoProps,
  SignaturePadRedoState,
} from './types'

export {
  getSignatureBounds,
  getSignatureStrokePath,
  isSignatureEmpty,
  signatureToSVG,
} from '@hamur/ui-core/signature-pad'
export type {
  SignatureBounds,
  SignatureExportOptions,
  SignaturePadValue,
  SignaturePoint,
  SignatureStroke,
  SignatureStrokeWidths,
} from '@hamur/ui-core'
export { signatureToBlob, signatureToDataURL } from '@hamur/ui-dom/signature-pad'
