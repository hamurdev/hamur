import type {
  AccordionChangeEventDetails,
  AccordionItemState,
  AccordionRootState,
} from '@hamur/ui-core'
import { getAccordionValue } from '@hamur/ui-core/accordion'
import { inject, type InjectionKey, type ShallowRef } from 'vue'
import {
  accordionItemPrimitive,
  accordionItemState,
  accordionPrimitive,
} from '@hamur/ui-dom/accordion'
import type { AccordionApi, AccordionRootFlags, AccordionView } from '@hamur/ui-dom/accordion'
import { useBaseUiId } from '../internals'
import { injectInstance, useOption } from '../primitive'

/** What a custom part reads from the `Accordion.Root` it sits in. */
export interface AccordionRootContextValue {
  readonly disabled: boolean
  handleValueChange(itemValue: any, nextOpen: boolean, details: AccordionChangeEventDetails): void
  readonly hiddenUntilFound: boolean
  readonly keepMounted: boolean
  readonly state: AccordionRootState
  readonly value: any[]
}

const selectRoot = (state: AccordionView, options: AccordionRootFlags) => ({
  disabled: Boolean(options.disabled),
  hiddenUntilFound: options.hiddenUntilFound ?? false,
  keepMounted: options.keepMounted ?? false,
  orientation: options.orientation,
  value: getAccordionValue(state.value, options.multiple),
})

/** The nearest `Accordion.Root`'s context; it throws outside one. */
export function useAccordionRootContext(): AccordionRootContextValue {
  const instance = injectInstance(accordionPrimitive)
  if (!instance) {
    throw new Error(
      'Base UI: AccordionRootContext is missing. Accordion parts must be placed within <Accordion.Root>.',
    )
  }
  const api = instance.api as unknown as AccordionApi
  const view = useOption(instance, selectRoot)
  return {
    get disabled() {
      return view.value.disabled
    },
    get hiddenUntilFound() {
      return view.value.hiddenUntilFound
    },
    get keepMounted() {
      return view.value.keepMounted
    },
    get value() {
      return view.value.value
    },
    get state() {
      const { value, disabled, orientation } = view.value
      return { value, disabled, orientation }
    },
    handleValueChange: (itemValue, nextOpen, details) =>
      void api.setItemOpen(itemValue, nextOpen, details, undefined),
  }
}

/** What the header, trigger and panel of an `Accordion.Item` read from it. */
export interface AccordionItemContextValue {
  /** The id the trigger would get: the trigger renders its own, so this one names nothing. */
  readonly defaultTriggerId: string
  readonly open: boolean
  readonly state: AccordionItemState
  /** The trigger registers its own id with the item itself: this registers nothing. */
  setTriggerId(update: (current: string | null | undefined) => string | null | undefined): void
  readonly triggerId: string | undefined
}

export const triggerIdKey: InjectionKey<ShallowRef<string | undefined>> = Symbol()

/** The nearest `Accordion.Item`'s context; it throws outside one. */
export function useAccordionItemContext(): AccordionItemContextValue {
  const instance = injectInstance(accordionItemPrimitive)
  if (!instance) {
    throw new Error(
      'Base UI: AccordionItemContext is missing. Accordion parts must be placed within <Accordion.Item>.',
    )
  }
  const defaultTriggerId = useBaseUiId().value
  const triggerId = inject(triggerIdKey)
  const view = useOption(instance, accordionItemState)
  return {
    defaultTriggerId,
    get open() {
      return view.value.open
    },
    get state() {
      return view.value
    },
    setTriggerId() {},
    get triggerId() {
      return triggerId?.value
    },
  }
}
