import { Autocomplete } from '@base-ui/react/autocomplete'
import { Cascader } from '@base-ui/react/cascader'
import { Combobox } from '@base-ui/react/combobox'
import { DataTable } from '@base-ui/react/data-table'
import { GridList } from '@base-ui/react/grid-list'
import { Lightbox } from '@base-ui/react/lightbox'
import { Listbox } from '@base-ui/react/listbox'
import { MentionInput } from '@base-ui/react/mention-input'
import { Menu } from '@base-ui/react/menu'
import { PhoneInput } from '@base-ui/react/phone-input'
import { Select } from '@base-ui/react/select'
import { Spotlight } from '@base-ui/react/spotlight'
import { TokenField } from '@base-ui/react/token-field'
import { TransferList } from '@base-ui/react/transfer-list'
import { Tree } from '@base-ui/react/tree'
import { TreeSelect } from '@base-ui/react/tree-select'
import { Treegrid } from '@base-ui/react/treegrid'
import { WheelPicker } from '@base-ui/react/wheel-picker'
import { itemsContract } from '../items'

itemsContract('autocomplete', Autocomplete)
itemsContract('cascader', Cascader)
itemsContract('combobox', Combobox)
itemsContract('data-table', DataTable)
itemsContract('grid-list', GridList)
itemsContract('lightbox', Lightbox)
itemsContract('listbox', Listbox)
itemsContract('mention-input', MentionInput)
itemsContract('menu', Menu)
itemsContract('phone-input', PhoneInput)
itemsContract('select', Select)
itemsContract('spotlight', Spotlight)
itemsContract('token-field', TokenField)
itemsContract('transfer-list', TransferList)
itemsContract('tree', Tree)
itemsContract('tree-select', TreeSelect)
itemsContract('treegrid', Treegrid)
itemsContract('wheel-picker', WheelPicker)
