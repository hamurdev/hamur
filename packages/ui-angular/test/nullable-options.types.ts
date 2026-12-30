import type { BottomNavigationScrollContainer } from '@hamur/ui-dom/bottom-navigation'
import type { BottomNavigationRoot } from '../src/bottom-navigation'
import type { CameraCaptureRoot } from '../src/camera-capture'
import type { NumberFieldRoot } from '../src/number-field'
import type { PhoneInputRoot } from '../src/phone-input'
import type { TableOfContentsRoot } from '../src/table-of-contents'

type Accepted<T extends ReturnType<BottomNavigationRoot['scrollContainer']>> = T
type Check<T extends true> = T
type Nullable<T extends string | number | null> = null extends T ? true : false

export type ScrollContainerInput = Accepted<BottomNavigationScrollContainer | undefined>

export type Inputs = [
  Check<null extends ReturnType<TableOfContentsRoot['value']> ? true : false>,
  Check<null extends ReturnType<CameraCaptureRoot['defaultDeviceId']> ? true : false>,
  Check<null extends ReturnType<PhoneInputRoot['country']> ? true : false>,
]

export type Changes = [
  Check<Nullable<Parameters<NumberFieldRoot['valueChange']['emit']>[0]['value']>>,
  Check<Nullable<Parameters<TableOfContentsRoot['valueChange']['emit']>[0]['value']>>,
  Check<Nullable<Parameters<CameraCaptureRoot['deviceIdChange']['emit']>[0]['deviceId']>>,
  Check<Nullable<Parameters<PhoneInputRoot['countryChange']['emit']>[0]['country']>>,
]
