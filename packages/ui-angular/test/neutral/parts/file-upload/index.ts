import { computed, effect, signal, untracked } from '@angular/core'
import type { Injector, Signal } from '@angular/core'
import { useRef, useState } from 'react'
import { getFileUploadId } from '@hamur/ui-core/file-upload'
import type { FileUploadRejection } from '@hamur/ui-core'
import { Fragment, createElement } from '@hamur/ui-behavior-tests/neutral'
import {
  FileUploadClear,
  FileUploadDropzone,
  FileUploadItem,
  FileUploadItemError,
  FileUploadItemName,
  FileUploadItemPreview,
  FileUploadItemRemove,
  FileUploadItemSize,
  FileUploadList,
  FileUploadRoot,
  FileUploadTrigger,
} from '../../../../src/file-upload'
import { FILE_UPLOAD_LIST } from '../../../../src/file-upload/context'
import { converter, currentHostInjector } from '../../adapter'
import type { ANode, HostDef, PartDef } from '../../renderer'

const part = (directive: PartDef['directive'], tag: string, outputs: PartDef['outputs'] = {}) =>
  ({ kind: 'part', directive, tag, outputs }) satisfies PartDef

const LIST = part(FileUploadList, 'ul')

type Rows = readonly File[] | readonly FileUploadRejection[]

/**
 * The list's files once its inputs are bound: read earlier, `rejected` has its default. An Angular
 * effect runs on a change detection after the inputs are applied, on a server too (`afterNextRender`
 * and a function component's effects do not run there), and renders the host again.
 */
function useFiles(injector: Injector) {
  const state = useRef<{ files: Signal<Rows>; rendered: Rows } | null>(null)
  const [, rerender] = useState(0)
  if (!state.current) {
    const bound = signal(false)
    const { files, rejected, rejections } = injector.get(FILE_UPLOAD_LIST)
    const read = computed(() => {
      if (!bound()) return []
      return rejected() ? rejections() : files()
    })
    const current = { files: read, rendered: read() }
    state.current = current
    effect(
      () => {
        untracked(() => bound.set(true))
        const next = read()
        untracked(() => {
          if (!Object.is(next, current.rendered)) {
            rerender((count) => count + 1)
          }
        })
      },
      { injector },
    )
  }
  state.current.rendered = state.current.files()
  return state.current.rendered
}

/** Track rejected rows by their record and pass that record to the Item input. */
function ItemsHost(props: { render: (file: File, index: number) => ANode | null }) {
  const rows = useFiles(currentHostInjector())
  return rows.map((row, index) => {
    const rejected = 'errors' in row
    const child = props.render(rejected ? row.file : row, index)
    return createElement(
      Fragment,
      { key: getFileUploadId(row) },
      rejected && child?.t === 'part' && child.def.directive === FileUploadItem
        ? { ...child, props: { ...child.props, rejection: row } }
        : child,
    )
  })
}

/** `List` with a function child renders it for each file, as the template's `@for` does. */
const List: HostDef = {
  kind: 'host',
  fn(props: Record<string, unknown>) {
    const { children, ...rest } = props
    const kids =
      typeof children === 'function'
        ? [createElement(ItemsHost, { render: children })]
        : [children ?? []].flat()
    return converter.build(LIST, rest, kids, null)
  },
}

export const FileUpload = {
  Root: part(FileUploadRoot, 'div', {
    onValueChange: ['valueChange', (event) => [event.value, event.details]],
    onFileReject: ['fileReject', (event) => [event.rejections, event.details]],
  }),
  Dropzone: part(FileUploadDropzone, 'div'),
  Trigger: part(FileUploadTrigger, 'button'),
  List,
  Item: part(FileUploadItem, 'li'),
  ItemPreview: part(FileUploadItemPreview, 'img'),
  ItemName: part(FileUploadItemName, 'span'),
  ItemSize: part(FileUploadItemSize, 'span'),
  ItemError: part(FileUploadItemError, 'span'),
  ItemRemove: part(FileUploadItemRemove, 'button'),
  Clear: part(FileUploadClear, 'button'),
}
