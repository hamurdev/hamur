import { Accordion } from '@base-ui/react/accordion'
import { AngleSlider } from '@base-ui/react/angle-slider'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { AvailabilityGrid } from '@base-ui/react/availability-grid'
import { Calendar } from '@base-ui/react/calendar'
import { CameraCapture } from '@base-ui/react/camera-capture'
import { Cascader } from '@base-ui/react/cascader'
import { Checkbox } from '@base-ui/react/checkbox'
import { CheckboxGroup } from '@base-ui/react/checkbox-group'
import { Clipboard } from '@base-ui/react/clipboard'
import { Collapsible } from '@base-ui/react/collapsible'
import { ColorPicker } from '@base-ui/react/color-picker'
import { ColorSwatchPicker } from '@base-ui/react/color-swatch-picker'
import { Combobox } from '@base-ui/react/combobox'
import { ContextMenu } from '@base-ui/react/context-menu'
import { CurrencyInput } from '@base-ui/react/currency-input'
import { DataTable } from '@base-ui/react/data-table'
import { DateField } from '@base-ui/react/date-field'
import { DatePicker } from '@base-ui/react/date-picker'
import { DateRangePicker } from '@base-ui/react/date-range-picker'
import { DateTimeField } from '@base-ui/react/date-time-field'
import { DurationField } from '@base-ui/react/duration-field'
import { Editable } from '@base-ui/react/editable'
import { EmojiPicker } from '@base-ui/react/emoji-picker'
import { Field } from '@base-ui/react/field'
import { FileUpload } from '@base-ui/react/file-upload'
import { GridList } from '@base-ui/react/grid-list'
import { ImageCompare } from '@base-ui/react/image-compare'
import { ImageCropper } from '@base-ui/react/image-cropper'
import { InfiniteScroll } from '@base-ui/react/infinite-scroll'
import { InlineCompletion } from '@base-ui/react/inline-completion'
import { Listbox } from '@base-ui/react/listbox'
import { MaskedInput } from '@base-ui/react/masked-input'
import { MediaPlayer } from '@base-ui/react/media-player'
import { MentionInput } from '@base-ui/react/mention-input'
import { Menu } from '@base-ui/react/menu'
import { Menubar } from '@base-ui/react/menubar'
import { MonthCalendar } from '@base-ui/react/month-calendar'
import { MonthField } from '@base-ui/react/month-field'
import { MonthPicker } from '@base-ui/react/month-picker'
import { MonthRangeCalendar } from '@base-ui/react/month-range-calendar'
import { MonthRangePicker } from '@base-ui/react/month-range-picker'
import { NumberField } from '@base-ui/react/number-field'
import { OTPField } from '@base-ui/react/otp-field'
import { Pagination } from '@base-ui/react/pagination'
import { PasswordInput } from '@base-ui/react/password-input'
import { PaymentCard } from '@base-ui/react/payment-card'
import { PhoneInput } from '@base-ui/react/phone-input'
import { PromptInput } from '@base-ui/react/prompt-input'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { RangeCalendar } from '@base-ui/react/range-calendar'
import { Rating } from '@base-ui/react/rating'
import { ReasoningDisclosure } from '@base-ui/react/reasoning-disclosure'
import { Repeater } from '@base-ui/react/repeater'
import { Scheduler } from '@base-ui/react/scheduler'
import { SearchField } from '@base-ui/react/search-field'
import { SegmentGroup } from '@base-ui/react/segment-group'
import { Select } from '@base-ui/react/select'
import { SignaturePad } from '@base-ui/react/signature-pad'
import { Slider } from '@base-ui/react/slider'
import { SortableList } from '@base-ui/react/sortable-list'
import { Splitter } from '@base-ui/react/splitter'
import { Spotlight } from '@base-ui/react/spotlight'
import { Stepper } from '@base-ui/react/stepper'
import { SwipeActions } from '@base-ui/react/swipe-actions'
import { Switch } from '@base-ui/react/switch'
import { TagGroup } from '@base-ui/react/tag-group'
import { TagsInput } from '@base-ui/react/tags-input'
import { TimeField } from '@base-ui/react/time-field'
import { TimePicker } from '@base-ui/react/time-picker'
import { TimeRangePicker } from '@base-ui/react/time-range-picker'
import { Timer } from '@base-ui/react/timer'
import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { TokenField } from '@base-ui/react/token-field'
import { Toolbar } from '@base-ui/react/toolbar'
import { Tooltip } from '@base-ui/react/tooltip'
import { TransferList } from '@base-ui/react/transfer-list'
import { Tree } from '@base-ui/react/tree'
import { TreeSelect } from '@base-ui/react/tree-select'
import { Treegrid } from '@base-ui/react/treegrid'
import { TruncatedText } from '@base-ui/react/truncated-text'
import { VoiceRecorder } from '@base-ui/react/voice-recorder'
import { WeekCalendar } from '@base-ui/react/week-calendar'
import { WeekPicker } from '@base-ui/react/week-picker'
import { WheelPicker } from '@base-ui/react/wheel-picker'
import { YearCalendar } from '@base-ui/react/year-calendar'
import { YearField } from '@base-ui/react/year-field'
import { YearPicker } from '@base-ui/react/year-picker'
import { YearRangeCalendar } from '@base-ui/react/year-range-calendar'
import { YearRangePicker } from '@base-ui/react/year-range-picker'
import { ZoomableView } from '@base-ui/react/zoomable-view'
import { limitsContract } from '../limits'

limitsContract('accordion', Accordion)
limitsContract('angle-slider', AngleSlider)
limitsContract('autocomplete', Autocomplete)
limitsContract('availability-grid', AvailabilityGrid)
limitsContract('calendar', Calendar)
limitsContract('camera-capture', CameraCapture)
limitsContract('cascader', Cascader)
limitsContract('checkbox', Checkbox)
limitsContract('checkbox-group', CheckboxGroup)
limitsContract('clipboard', Clipboard)
limitsContract('collapsible', Collapsible)
limitsContract('color-picker', ColorPicker)
limitsContract('color-swatch-picker', ColorSwatchPicker)
limitsContract('combobox', Combobox)
limitsContract('context-menu', ContextMenu)
limitsContract('currency-input', CurrencyInput)
limitsContract('data-table', DataTable)
limitsContract('date-field', DateField)
limitsContract('date-picker', DatePicker)
limitsContract('date-range-picker', DateRangePicker)
limitsContract('date-time-field', DateTimeField)
limitsContract('duration-field', DurationField)
limitsContract('editable', Editable)
limitsContract('emoji-picker', EmojiPicker)
limitsContract('field', Field)
limitsContract('file-upload', FileUpload)
limitsContract('grid-list', GridList)
limitsContract('image-compare', ImageCompare)
limitsContract('image-cropper', ImageCropper)
limitsContract('infinite-scroll', InfiniteScroll)
limitsContract('inline-completion', InlineCompletion)
limitsContract('listbox', Listbox)
limitsContract('masked-input', MaskedInput)
limitsContract('media-player', MediaPlayer)
limitsContract('mention-input', MentionInput)
limitsContract('menu', Menu)
limitsContract('menubar', Menubar)
limitsContract('month-calendar', MonthCalendar)
limitsContract('month-field', MonthField)
limitsContract('month-picker', MonthPicker)
limitsContract('month-range-calendar', MonthRangeCalendar)
limitsContract('month-range-picker', MonthRangePicker)
limitsContract('number-field', NumberField)
limitsContract('otp-field', OTPField)
limitsContract('pagination', Pagination)
limitsContract('password-input', PasswordInput)
limitsContract('payment-card', PaymentCard)
limitsContract('phone-input', PhoneInput)
limitsContract('prompt-input', PromptInput)
limitsContract('radio', Radio)
limitsContract('radio-group', RadioGroup)
limitsContract('range-calendar', RangeCalendar)
limitsContract('rating', Rating)
limitsContract('reasoning-disclosure', ReasoningDisclosure)
limitsContract('repeater', Repeater)
limitsContract('scheduler', Scheduler)
limitsContract('search-field', SearchField)
limitsContract('segment-group', SegmentGroup)
limitsContract('select', Select)
limitsContract('signature-pad', SignaturePad)
limitsContract('slider', Slider)
limitsContract('sortable-list', SortableList)
limitsContract('splitter', Splitter)
limitsContract('spotlight', Spotlight)
limitsContract('stepper', Stepper)
limitsContract('swipe-actions', SwipeActions)
limitsContract('switch', Switch)
limitsContract('tag-group', TagGroup)
limitsContract('tags-input', TagsInput)
limitsContract('time-field', TimeField)
limitsContract('time-picker', TimePicker)
limitsContract('time-range-picker', TimeRangePicker)
limitsContract('timer', Timer)
limitsContract('toggle', Toggle)
limitsContract('toggle-group', ToggleGroup)
limitsContract('token-field', TokenField)
limitsContract('toolbar', Toolbar)
limitsContract('tooltip', Tooltip)
limitsContract('transfer-list', TransferList)
limitsContract('tree', Tree)
limitsContract('tree-select', TreeSelect)
limitsContract('treegrid', Treegrid)
limitsContract('truncated-text', TruncatedText)
limitsContract('voice-recorder', VoiceRecorder)
limitsContract('week-calendar', WeekCalendar)
limitsContract('week-picker', WeekPicker)
limitsContract('wheel-picker', WheelPicker)
limitsContract('year-calendar', YearCalendar)
limitsContract('year-field', YearField)
limitsContract('year-picker', YearPicker)
limitsContract('year-range-calendar', YearRangeCalendar)
limitsContract('year-range-picker', YearRangePicker)
limitsContract('zoomable-view', ZoomableView)
