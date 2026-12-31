'use client'
import * as React from 'react'
import { getFileUploadId } from '@hamur/ui-core/file-upload'
import {
  fileUploadPrimitive,
  selectFileUploadRejections,
  selectFileUploadValue,
  type FileUploadListEntry,
} from '@hamur/ui-dom/file-upload'
import type { BaseUIComponentProps } from '../../internals/types'
import { instanceContext, usePart, useRootInstance, useSelect } from '../../internals/primitive'

/** Whether the Items are placed in the list of rejections. */
export const FileUploadListContext = React.createContext<FileUploadListEntry>(false)

/**
 * The files of the value, or with `rejected` the files of the last attempt that were not added.
 * The element stays when the list is empty.
 * Renders a `<ul>` element.
 *
 * Documentation: [Base UI File Upload](https://base-ui.com/react/components/file-upload)
 */
export const FileUploadList = function FileUploadList(props: FileUploadList.Props) {
  const instance = useRootInstance(instanceContext(fileUploadPrimitive), 'FileUpload')
  const { rejected = false, children } = props
  const value = useSelect(instance, selectFileUploadValue)
  const rejections = useSelect(instance, selectFileUploadRejections)
  const items =
    typeof children !== 'function'
      ? children
      : rejected
        ? rejections.map((entry, index) => (
            <FileUploadListContext.Provider key={getFileUploadId(entry)} value={entry}>
              {children(entry.file, index)}
            </FileUploadListContext.Provider>
          ))
        : value.map((file, index) => (
            <React.Fragment key={getFileUploadId(file)}>{children(file, index)}</React.Fragment>
          ))
  return (
    <FileUploadListContext.Provider value={rejected}>
      {usePart(instance, 'list', { ...(props as object), children: items }, 'ul')}
    </FileUploadListContext.Provider>
  )
} as unknown as React.ForwardRefExoticComponent<
  Omit<FileUploadList.Props, 'ref'> & React.RefAttributes<HTMLUListElement>
>

export interface FileUploadListState {
  /**
   * Whether the list shows the last attempt's rejections.
   */
  rejected: boolean
  /**
   * Whether the list has no files.
   */
  empty: boolean
}

export interface FileUploadListProps extends Omit<
  BaseUIComponentProps<'ul', FileUploadListState>,
  'children'
> {
  /**
   * Whether the list shows the files of the last attempt that were not added, instead of the
   * value.
   * @default false
   */
  rejected?: boolean | undefined
  /**
   * The items, or a function of each file and its index that returns one, keyed by the file.
   */
  children?: React.ReactNode | ((file: File, index: number) => React.ReactNode) | undefined
}

export namespace FileUploadList {
  export type State = FileUploadListState
  export type Props = FileUploadListProps
}
