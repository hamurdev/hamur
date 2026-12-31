import type {
  ChangeEventDetails,
  DurationFieldUnitDisplay,
  DurationLargestUnit,
  TimeGranularity,
} from '@hamur/ui-core'
import type { DateFieldRootBaseProps, DateFieldRootChangeEventReason } from '../date-field/types'

export type { DateFieldRootState as DurationFieldRootState } from '../date-field/types'

export type DurationFieldRootChangeEventReason = DateFieldRootChangeEventReason | 'none'
export type DurationFieldRootChangeEventDetails =
  ChangeEventDetails<DurationFieldRootChangeEventReason>

export interface DurationFieldRootProps extends Omit<
  DateFieldRootBaseProps,
  'onIncompleteChange' | 'forceLeadingZeros' | 'placeholderValue' | 'today' | 'timeZone'
> {
  /**
   * The duration as an ISO 8601 string such as `'PT1H30M'`, `null` for none. Use when controlled.
   */
  value?: string | null | undefined
  /**
   * The duration when initially rendered. Use when uncontrolled.
   */
  defaultValue?: string | null | undefined
  /**
   * Event handler called when the value changes, `null` once every segment is empty.
   */
  onValueChange?:
    | ((value: string | null, details: DurationFieldRootChangeEventDetails) => void)
    | undefined
  /**
   * The shortest valid duration. A shorter one is invalid; typing is not blocked.
   */
  min?: string | undefined
  /**
   * The longest valid duration. A longer one is invalid; typing is not blocked. It bounds the
   * first segment, which otherwise ends at 999.
   */
  max?: string | undefined
  /**
   * The unit of the first segment, and the largest unit of the value.
   * @default 'hours'
   */
  largestUnit?: DurationLargestUnit | undefined
  /**
   * The finest segment shown. By default, the field infers it from `step` or uses minutes.
   */
  granularity?: TimeGranularity | undefined
  /**
   * The arrow key increment in seconds. With the default units, `900` steps by 15 minutes.
   * A step of `5400` works when `largestUnit` is `'minutes'`. Step size does not affect validity.
   */
  step?: number | undefined
  /**
   * How the unit words are written; `'none'` separates the numbers with the locale's time separator.
   * @default 'short'
   */
  unitDisplay?: DurationFieldUnitDisplay | undefined
}
