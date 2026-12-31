# Changelog

## 0.9.2 (2026-12-31)

Large trees and tables respond much faster, and more than 100 fixes for focus, screen readers, dates, forms and touch.

### Improvements

- DataTable: an arrow key or a checked row updates only the rows and cells it touches. With 1,000 rows, an arrow key takes about 30 ms instead of 780 on a slow device.
- Treegrid: selecting, moving and collapsing no longer slow down with the square of the rows. Selecting all of 2,000 rows is about 10 times as fast.
- Tree: typing a letter in a large tree is faster.
- Tree: a large tree with many expanded branches mounts much faster: 10,000 items in about 9 seconds instead of 5 minutes on a slow device.

### Fixes

- Names: a blank label, or a reference to an empty element, no longer hides the generated or Field name in fields, menus, breadcrumbs, lists, trees and buttons.
- Forms: a control follows the form its `form` attribute names, on reset and on submit.
- Calendars and pickers: canceling a range change announces "Range selection canceled" and ends the pending range. Today follows midnight and the time zone.
- CalendarHeatmap accepts at most 65,535 days, and its scale at most 65,535 levels.
- Scheduler: events keep their local hour in month view, and dates are announced across midnight.
- TimePicker keeps the focus when its columns change, and takes its precision from the step.
- DurationField: pasted fractions of a second are read, and a paste over the limit is refused.
- MaskedInput and CurrencyInput keep the value and the selection through paste, overwrite and mask changes.
- Autocomplete and InlineCompletion keep the completion of the last key press.
- Select: browser autofill matches a value before a label.
- Slider: Home, End and the arrow keys keep decimal limits exact.
- FileUpload: every rejected file has its own row and its own dismissal, files with the same name are told apart by their path, and the size message says "at most".
- Accordion: single mode shows one open item, and asking for the state an item already has reports no change.
- Tabs: `null` keeps no tab selected.
- Splitter keeps the limits of every panel when the keyboard or the container resizes it.
- Header, Sticky, TableOfContents, Section Nav and AlphabetIndex follow layout changes, and keep the chosen section until the reader scrolls.
- Virtualizer, InfiniteScroll and Scheduler find their scroll container through shadow roots and slots.
- SortableList, TransferList and Repeater keep duplicate entries and the original objects when items move.
- Toast: a toast that reuses an id gets its own time on screen.
- SwipeActions run only the action of the side where the swipe ends, and Tour leaves arrow keys with a modifier alone.
- Log, MessageThread, LiveAnnouncer and LoadingOverlay no longer announce stale messages or lose waiting ones.
- AnnouncementBanner, ListDetail and DrillDownMenu return the focus to a visible element.
- VoiceRecorder: a second finger no longer stops a recording.
- ImageCropper starts a rotated image with the largest crop that fits.
- SearchHighlight and TokenField no longer split emoji and combined characters.
- TruncatedText opens its popup when the focus arrives before the text is measured.
- React: charts and other browser-only parts report a load error to the latest error handler.
- Vue: Accordion triggers expose their current id until they unmount, and Tabs their pending state.
- Solid: charts update when their data or settings change.
- Solid: CameraCapture keeps the chosen camera and the focus when its children update.
- Angular: Types: inputs and outputs that can be `null` say so. A strict handler may need to accept `null`.
- Angular: Accordion no longer keeps the label of a removed trigger.
- Angular: closing a popup while its component is destroyed no longer emits an event.
- Web components: Select: the root element keeps its `id` and the trigger has its own; both had the same `id` before. Look the trigger up inside the root if you found it by that `id`.
- Web components: control state survives moving an element in the document.

## 0.9.1 (2026-12-28)

Fixes for touch, languages, screen readers and canceled changes, and large trees that mount much faster.

### Improvements

- Tree mounts large lists much faster: 5,000 visible nodes take about 0.5 to 1.1 seconds instead of 1.7 to 2.6, and in web components 0.5 seconds instead of more than a minute.

### Fixes

- Slider: a page scroll that starts on the track no longer changes the value. The value changes on a tap or once the finger moves along the track; a Slider whose `touch-action` does not allow scrolling still answers on press.
- ImageCompare: starting a pinch or a scroll no longer moves the divider.
- NumberField: holding a step button stops when the system cancels the touch, and follows only the finger that started it.
- NumberField, OTPField and PhoneInput accept the decimal digits of every script, such as Hindi.
- Combobox, Autocomplete and PhoneInput: searching "strasse" finds "Straße", and a letter with a separate accent mark matches its composed form.
- Typing to jump in lists, menus and trees matches the exact letter first, then its base letter, and accepts characters made of several code units.
- The date and time fields read pasted day periods with other punctuation or direction marks.
- JsonTreeView keeps the order of sorted keys when the page hydrates in another locale.
- Combobox and Autocomplete keep the name of the field while the list is open.
- The lists of Select, Combobox and Autocomplete take the name of their control, and the dialogs of Cascader, TreeSelect and PhoneInput the name of their trigger. A name you set wins.
- Checkbox: the check mark is no longer read as part of the label.
- Input, Field, MentionInput and the filter of TransferList: a canceled edit no longer stays on screen.
- The pickers no longer move the calendar before a canceled opening.
- Slider: a thumb ignores a change that arrives after it was disabled.
- Tree and EmojiPicker ignore late results of data that was already replaced.
- WeekCalendar keeps the focus when new limits disable the focused week.
- Vue: a page cached by `KeepAlive` no longer leaves its open dialog on screen or the next page locked.
- Vue: `v-model.trim` and `v-model.number` work.
- Vue: CheckboxGroup follows a `shallowRef` array changed in place.
- Solid: CheckboxGroup follows changes made inside a store.
- Solid: the popup of WeekPicker stays open when another prop changes.
- Web components: writing a property is no longer reported as a change by the user.
- Web components: the triggers of a Menubar work again once it is enabled.
- Web components: the calendars keep the focus when their cells move.
- Types: `calendar.d.ts` of `@hamur/ui-core` is valid in apps that check the types of their dependencies.

## 0.9.0 (2026-12-26)

AI agents can use every component through its own actions, each step with your approval, and more than 150 defects are fixed.

### Breaking Changes

- `createAgent` from `@hamur/ui-dom/agent/index` requires `allow` and asks it before every step. Pass a function that approves or refuses: `createAgent({ allow: ({ step }) => confirmStep(step) })`. The new `root` limits the agent to a part of the page.
- `snapshot()` and `query()` of an agent return `{ entries, nextCursor, truncated }` instead of an array. Read `entries`, and pass the cursor to get the next page.
- The state an agent reads names the choices of a list by key instead of by value. A key is valid while the component is mounted and its label stays the same; query again after that.
- `agent` is gone from the definitions of Switch, Checkbox and Popover. The bridge knows what each component allows.
- Autocomplete in Svelte: types only. `Autocomplete.Root` no longer lists `valueChangeAction` and `onActionError`, which did nothing. Remove them.
- DurationField in Angular: types only. `hamurDurationFieldRoot` no longer lists `forceLeadingZeros`, `placeholderValue`, `today`, `timeZone` and `incompleteChange`, which did nothing. Remove them.

### AI agents

- An agent can choose, type, set dates, times and numbers, page, sort, expand, play, zoom and check fields in every component that allows it. Limits, disabled choices and refused changes hold as they do for a person.
- Submitting forms, signing, picking files, the camera, the microphone and running commands stay with a person. Passwords, card fields and one-time codes are never read.
- `data-agent-hidden` and `data-agent-secret` keep parts of a page from the agent, also in portals, shadow roots and frames.
- `registerTools` offers the same actions to the agent of the browser through WebMCP.
- A refused step says what to do, such as which date is unavailable or which columns can be sorted.
- A page that does not import the bridge does not load it.

### Improvements

- Menu loads its filtering only with `Menu.FilterProvider`. ContextMenu is about 6.7 kB gzip smaller in React, Vue, Svelte, Solid and Angular.
- The packages no longer carry texts that only the docs tools read: about 5 kB gzip less on a page with every component.

### Fixes

- A drag belongs to the pointer that started it. A second finger, a lost capture, or a control that is disabled or removed no longer leaves it stuck: Slider, Splitter, NumberField, SwipeActions, ScrollArea, Scheduler, ImageCropper, ColorPicker and Drawer.
- Keys pressed while an input method is composing no longer navigate, choose or close: Cascader, TreeSelect, TransferList, NumberField, the date and time fields, OTPField and the inputs inside grids.
- Range selection in GridList, DataTable, Treegrid and Listbox starts at the right row after a canceled or refused change, and the announcement reports what was accepted.
- Lists follow items that move, change or disappear while one has the focus: Listbox, Select, Combobox, Tree, Treegrid, GridList and DataTable.
- Form controls find their form, label and focus inside shadow roots and frames, and follow a form that is replaced.
- A modal hides the right siblings in shadow roots and frames, and keeps status, alert and log messages available behind it.
- Select keeps a value whose option scrolls out of a virtualized list, and clears one whose option was deleted.
- Tree and Treegrid: checking a branch that is not loaded waits for its children, and children that arrive after their branch is gone are ignored.
- Listbox: a range no longer reaches items that left the data.
- DataTable moves the focus when the active column is hidden.
- DatePicker follows a value that changes while it is open, and Calendar moves the focus when new limits exclude the focused day.
- The date and time fields fail native validation with an unavailable value.
- TimePicker and TimeRangePicker: a step that rounds to zero no longer hangs the page, and an hour with free seconds can be chosen.
- NumberField: an unfinished number blocks the submission instead of sending the previous one, and a pasted `1.2K` is refused in compact notation.
- CurrencyInput shows amounts beyond the numeric range instead of infinity.
- CurrencyInput, NumberField and Splitter show the same text on the server and in the first client render, whatever the locale of the browser.
- TextareaAutosize, MentionInput and TokenField keep a leading blank line of the server HTML.
- OTPField counts characters, not UTF-16 units.
- FileUpload: a form reset drops files that are still being checked.
- SaveBar checks every form it saves, keeps server errors with a moved Repeater row and sees changes of the pickers.
- CheckboxGroup: the parent leaves read-only children alone.
- Slider accepts a decimal step at the minimum distance, and thumbs that cannot cross expose their real bounds.
- Autocomplete: a converter for object items no longer receives the typed text.
- Popconfirm: a pending confirmation stays with the row it was opened from.
- Popups: Escape closes a popover inside a dialog before the dialog, a press on a child of a nested dialog's backdrop closes that dialog, and a popup opened again keeps its exit animation.
- Focus returns inside the right document, never to a disabled opener.
- Menu applies its filter again when the text of an item changes, and a submenu whose close is canceled keeps the focus.
- Toast: a toast added from `onRemove` is kept, and closing another toast no longer moves the focus.
- Accordion and Collapsible: find in page inside a nested panel no longer closes the outer one.
- Lightbox: a controlled `zoom` reaches the image, an RTL swipe shows the slide it leads to, `onValueChangeComplete` runs after a slide change, and a slideshow stops when reduced motion turns on.
- Tour, Lightbox, Menu and NavigationMenu leave the arrow keys to a radio or range input inside them.
- Tour: going back to a step without a target goes on backward.
- Pagination reports a page that changes with the page size.
- Drawer reports the right progress for an upward drag between snap points.
- Toolbar: a disabled input cannot be edited by paste or drop.
- Scheduler: an event cannot be dropped on an unavailable day in month view, and moving one by keyboard follows the arrow in RTL.
- SortableList asks `canMove` again on drop.
- InfiniteScroll: loads at both ends count and focus their own items.
- Virtualizer: `align: 'auto'` leaves a visible item where it is.
- MediaPlayer: a new media element brings its own volume and mute state, and `defaultCurrentTime` works when the metadata was there first.
- Timer: a new `interval` keeps a paused countdown paused.
- ImageCompare: a press on a vertical track snaps to the nearest step.
- ImageCropper: an exported image stays within `maxArea`.
- JsonTreeView highlights matches with quotes, line breaks, backslashes and a Greek final sigma.
- MessageThread updates its day separators when the time zone changes and jumps to the right message among virtual rows.
- BottomNavigation leaves keyboard mode when the keyboard closes while the page is zoomed.
- Sidebar reads its saved state again when the browser restores the page.
- An action that returns a lazy promise, such as a database query, runs once per change.
- React: Timer and SearchField follow their new target or value when React Activity shows them again.
- Vue: a FocusTrap cached by KeepAlive no longer leaves the page inert.
- Svelte: Treegrid shows its rows after they change.
- Svelte and Solid: Avatar keeps its loaded image when a listener changes, and its fallback appears on time when the initials change.
- Web components: a bare import, such as `import '@hamur/ui-web/slider'`, defines every element in a bundle.
- Web components: RadioGroup, CheckboxGroup and AngleSlider go back to their default when the form is reset.
- Web components: The `open` property of the pickers follows the popup and can be written.
- Web components: Menubar, Tabs, Toolbar, Stepper, Splitter, Pagination and Composite follow a direction that changes while mounted.
- Web components: Form and Field have `actionsRef` with `validate`; ColorPicker has `actionsRef` and `onOpenChangeComplete`.
- Web components: DataTable's Select All is no longer disabled in the server HTML.
- Web components: an open Menu follows changes of its filter provider, and Cascader shows children that change.
- Web components: Types: the callbacks and actions of the pickers, the channels of ColorPicker and the group of JsonTreeView are declared.

## 0.8.0 (2026-12-24)

Thirty-two new components, from a page header to a voice recorder, and a long press that works with a pen.

### Breaking Changes

- ContextMenu opens on a long press through Pointer Events instead of touch events, so a pen works too. If you stop the long press in a `touchstart` handler, do it in `pointerdown`. Tests that fire touch events fire pointer events (`pointerType: 'touch'`, `isPrimary: true`, `button: 0`). The event of the open is a `pointerdown` or a `contextmenu`, never a `TouchEvent`.
- A form reset is handled in the next task, not at once, so that a reset the app cancels keeps the values. Right after `form.reset()`, `new FormData(form)` can still read the old values, and a value you set in the same task can be overwritten. Wait for the change before you read the form or load another record. Web components take the reset when the browser accepts it.
- FileUpload with a controlled `value` forgets the list of an add right after it. If you set `value` later, for example once an upload has finished, an add made in between no longer brings the earlier file. Set `value` as soon as the change is reported, and keep the state of the upload apart.
- Tabs and SegmentGroup: the `right` and `bottom` variables of the indicator no longer include the overflow of a positioned list. If your CSS corrects them, remove the correction.
- PromptInput and Treegrid in Vue: types only. A submit handler of `PromptInput.Root` takes the message (`text` and `files`) and the event details in place of a DOM `SubmitEvent`; call `cancel()` on the details. The default slot of `Treegrid.Body` gives `rows` instead of `state`.
- EmojiPicker in Solid: types only. `EmojiPicker.Search` checks the native attributes of an input. Give a value that fails the type it asks for, such as a string for `placeholder`.

### New components

- **Sticky**: an element that stays at the edge of its scroll container, says when it is stuck, stacks with others and keeps focus and jumps clear of what it covers.
- **Header**: a page header of one or more rows, each of which stays, leaves with the page, hides on the way down or gets compact.
- **ColorMode**: the reader's light, dark or system choice, kept in `localStorage` or a cookie and applied before the first paint. It is a store, with no element of its own.
- **Log**: a region for lines that keep arriving, such as build output. It follows its end, stops when the reader scrolls away and says how much is new.
- **LinkCard**: a card or row whose whole surface follows the one link inside it, while its text stays selectable and its own controls work.
- **LoadingOverlay**: covers a region while it loads, blocks it for every input and gives the focus back afterwards.
- **SectionNav**: a row of links to the sections of one place, with the current one marked and an indicator that moves between them.
- **TableOfContents**: the "On this page" list of links that marks the section being read.
- **TruncatedText**: text cut to its box, at the end, after some lines or in the middle, that shows the whole string only when it is really cut.
- **DurationField**: a length of time typed in segments, such as 1 hr 30 min, with an ISO 8601 value.
- **DrillDownMenu**: a navigation of many levels, shown one level at a time with a way back.
- **SwipeActions**: a list row that slides aside to uncover actions, which a button and keys reach too.
- **AnimatedImage**: an animated picture with a button that stops it. It starts stopped for a reader who prefers reduced motion.
- **ListDetail**: a list and the thing picked from it, side by side or one at a time as your CSS decides.
- **ZoomableView**: a box that zooms and pans a picture or a drawing by wheel, gesture, key or button.
- **AnnouncementBanner**: one message at a time above a page, by priority, with dismissals that are kept and do not flash on the next load.
- **Stories**: timed items one after another, with a bar for each, hold to pause, and video or audio that sets the pace.
- **CameraCapture**: a live camera picture, a photo of it, a look at the photo and a `File`.
- **PaymentCard**: the number, expiry date and security code of a card, formatted as they are typed and sharing one brand.
- **MessageThread**: a conversation with grouped messages, day separators, an unread marker and alternative replies.
- **RollingNumber**: a number whose digits roll to the new value.
- **TokenField**: experimental; a line of text with tokens inside it, such as people or commands.
- **ReasoningDisclosure**: the thinking or tool call of a reply, open while it streams, folded when it is done, with the time it took.
- **InlineCompletion**: a suggestion as grey text after the caret, taken whole, by word or by line. It works in PromptInput too.
- **SearchHighlight**: find in content, with a count, previous and next, also in folded content and windowed lists.
- **AvailabilityGrid**: days by time slots on which people paint when they are free, and the answers of a group as a heat view.
- **VoiceRecorder**: records, pauses and plays back a voice message, as a form value or an attachment of PromptInput.
- **Repeater**: form rows that are added, removed and moved, with names, focus and errors that follow their row.
- **SaveBar**: shows that forms have unsaved changes, saves or discards them together and guards leaving the page.
- **WheelPicker**: columns that scroll and snap to a value, such as a time or a date.
- **Citation**: numbered markers in a text, a popup with their sources, and a source list that links back.
- **AlphabetIndex**: a strip of letters that jumps to the sections of a long list, also a virtualized one.

### Improvements

- Popover takes `announce`: a press opens a short note that is read out while the focus stays on the trigger.
- Splitter: `step` and `largeStep` take units, such as `10px`, and the details of a change have `getSizeInPixels(panel)`.
- Slider has `--slider-range-start` and `--slider-range-end`, so CSS can draw over the chosen range, as in the new histogram example.
- MediaPlayer takes `duration`, the length of a file that does not report one. The server HTML shows it too. In Angular the input is `fallbackDuration`.
- FileUpload has `actionsRef` with `add(files)`, which runs the checks of a picked file.
- Virtualizer with `anchor="end"` stays at its end when its scroller changes size.
- Nuxt: pages load less code when they use single parts of the date and time pickers, and the app's own composables win over the module's. `useColorMode` also gives way to the one of `@nuxtjs/color-mode` or VueUse.

### Fixes

- The action props (`clickAction`, `submitAction`, `valueChangeAction`, `valueCommittedAction`) run in production builds of Vite, webpack and Rollup, which dropped them without a word.
- Slider and AngleSlider have their name in the server HTML when the Label comes before the thumb.
- Slider gives the focus back after a key only once the new value is in the page.
- ImageCropper keeps Ctrl or Cmd with the wheel from zooming the page at a zoom limit.
- Tooltip waits for its delay again after the trigger of an earlier tooltip was removed.
- Timer: a negative `add` changes nothing. It could complete a paused countdown.
- InfiniteScroll keeps a scroll the reader makes while older items load at the start.
- OverflowList no longer causes ResizeObserver loop errors when its More button changes the height.
- CalendarHeatmap's legend shows no range for a level that no value can reach.
- BottomNavigation no longer collapses or expands when content loads above the reader.
- MaskedInput, CurrencyInput and PhoneInput apply an edit once when the browser cannot cancel it.
- DataTable, Treegrid and GridList tell a press on a row from one on a control or on selected text, also in slots and shadow roots.
- Popover: removing one trigger no longer cancels the pending hover of another.
- Popover, Menu and Tooltip stay closed when their trigger is disabled during the hover delay.
- Avatar keeps an image that loads while the old one leaves.
- AngleSlider and ImageCompare ask again for a value the app refused.
- Lightbox autoplay goes on after a refused change, and runs when the Lightbox is open from the start.
- Clipboard is ready again after it was hidden while copying or before its status timed out.
- Tour goes on when a step it waits for, or one before it, is removed.
- Toast: a hovered toast stays open, also after an earlier one left under a moving pointer.
- Scheduler ends a keyboard grab when its event is removed.
- Stepper completes a step, moves the focus and announces the new one only once the value is there.
- Splitter keeps the sizes of the app when the app refuses a change and the container is resized.
- MaskedInput and CurrencyInput undo and redo an edit again after the app refused it.
- Typing with an input method works again when the input is replaced during a composition: SearchField, TagsInput, MentionInput, TokenField, OTPField, Combobox, Autocomplete and the Menu filter.
- Tabs and SegmentGroup in Angular: the indicator no longer keeps its place from the server HTML when the page changed before hydration.
- Vue: a part whose rendered component is absent at first works once it appears.
- Web components: SearchField, Tree, TreeSelect, Input and JsonTreeView upgrade and move without losing text, rows or focus.
- Entries with action props grow by about 1.4 kB gzip, the code that was missing, and some others by about 1%.

## 0.7.0 (2026-12-19)

Bottom Navigation arrives: the bar at the bottom of a phone-sized screen.

### New components

- **BottomNavigation**: a bar of three to five links to an app's main pages, with icons, labels and badges. It can collapse as the page scrolls, marks itself while the on-screen keyboard is open so your CSS can hide it, and publishes its height, safe area included, as `--bottom-navigation-height`.

## 0.6.0 (2026-12-17)

Treegrid arrives, and five more controls save to a server on their own.

### New components

- **Treegrid**: a table whose rows open into nested rows, with arrow-key navigation over rows and cells, children loaded on demand, cascading selection, sorting and virtualized rows.

### Improvements

- SegmentGroup, Rating, Editable, SortableList and TagsInput take an async `valueChangeAction`: the new value shows while it saves, and a failure brings back the last saved one.

## 0.5.0 (2026-12-15)

Three new components, for chat, images and phone numbers.

### New components

- **PromptInput**: a chat composer with a growing textarea, attachments, submit and stop, and a submit action whose updates stream as they arrive.
- **ImageCompare**: a before-and-after slider over two images, driven by a native range input.
- **PhoneInput**: a telephone field with a country picker, as-you-type formatting and an E.164 value. Its metadata comes from the new `@hamur/phone-data`.

### Improvements

- Popup triggers run one effect pass instead of several.

## 0.4.0 (2026-12-13)

An app shell, time pickers, a media viewer and a heatmap of days.

### New components

- **Sidebar**: an app shell that collapses to an icon rail or hides, resizes, becomes a drawer on narrow screens and remembers its state, applied before the first paint.
- **TimePicker**: a time field with a popup that picks a time from a list.
- **TimeRangePicker**: a start and an end time with a popup that picks both in turn.
- **Lightbox**: a modal image and video viewer with zoom, pan, swipe and a slideshow.
- **CalendarHeatmap**: a grid of days with levels, a legend and single or range selection.

### Fixes

- EmojiPicker shows the group a category jumps to while an emoji far away has focus.

## 0.3.0 (2026-12-12)

EmojiPicker search finds what you mean.

### Behavior changes

- EmojiPicker search matches the start of a word: every word typed has to start a word of the emoji's name, tags or shortcodes, so "cat" no longer finds "telephone" through "communication". Text in a script written without spaces (Han, Hiragana, Katakana, Thai, Lao, Khmer, Myanmar, Tibetan, Bopomofo) still matches anywhere. To keep matching the middle of a word, pass `filter` to the Root.

### Fixes

- Page Down pages by measured rows when the viewport has no layout height.

## 0.2.0 (2026-12-11)

Controls that save to a server, and two new components.

### New components

- **AgentAvatar**: a face that shows what an agent is doing.
- **EmojiPicker**: a searchable grid of emoji with categories, skin tones and recent ones. Its data comes from `@hamur/emoji-data`.

### Improvements

- Checkbox, Checkbox Group, Toggle, Toggle Group, Radio Group, Tabs, Select, Combobox, Slider, Number Field, Button and Form take an async action: they show its pending state, keep an optimistic value and report `actionError`.

## 0.1.0 (2026-12-10)

First release. The logic of every component is written once in `@hamur/ui-core` and `@hamur/ui-dom`, and an adapter renders it in React, Vue, Svelte, Angular, Solid and as web components, with one entry point per component.
