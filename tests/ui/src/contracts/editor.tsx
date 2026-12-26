import { SearchField } from '@base-ui/react/search-field'
import { Location } from '../cascader/fixtures'
import { Members } from '../data-table/fixtures'
import { Picker } from '../emoji-picker/fixtures'
import { Files } from '../grid-list/fixtures'
import { Basic as Mentions } from '../mention-input/fixtures'
import { PhoneFixture } from '../phone-input/fixtures'
import { Basic as Tokens } from '../token-field/fixtures'
import { TransferFixture } from '../transfer-list/fixtures'
import { Files as TreeFiles } from '../treegrid/fixtures'

export type Parts = Record<string, any>

export function editor(id: string, P: any, props: Parts) {
  const note = <input aria-label="Note" data-testid="note" />
  switch (id) {
    case 'grid-list':
      return <Files options={{ extra: { report: note } }} />
    case 'data-table':
      return (
        <Members
          rootProps={{ grid: true }}
          options={{ actions: true, extra: { 'alan-actions': note } }}
        />
      )
    case 'treegrid':
      return <TreeFiles options={{ actions: true }} />
    case 'input':
    case 'textarea-autosize':
      return <P aria-label="Code" {...props} />
    case 'otp-field':
      return (
        <P.Root length={2} {...props}>
          <P.Input />
          <P.Input />
        </P.Root>
      )
    case 'payment-card':
      return (
        <P.Root>
          <P.Number aria-label="Number" {...props} />
          <P.Expiry />
          <P.Cvc />
        </P.Root>
      )
    case 'currency-input':
      return (
        <P.Root currency="USD" {...props}>
          <P.Input aria-label="Amount" />
        </P.Root>
      )
    case 'masked-input':
      return (
        <P.Root mask="999 999" {...props}>
          <P.Input aria-label="Code" />
        </P.Root>
      )
    case 'editable':
      return (
        <P.Root defaultEditing {...props}>
          <P.Preview />
          <P.Input aria-label="Name" />
        </P.Root>
      )
    case 'phone-input':
      return <PhoneFixture rootProps={props} />
    case 'transfer-list':
      return <TransferFixture filters rootProps={props} />
    case 'mention-input':
      return <Mentions rootProps={props} />
    case 'token-field':
      return <Tokens rootProps={props} />
    case 'emoji-picker':
      return <Picker rootProps={props} />
    case 'search-highlight':
      return (
        <P.Root {...props}>
          <P.Search>
            <SearchField.Input aria-label="Find" />
          </P.Search>
          <P.Content>Apple</P.Content>
        </P.Root>
      )
    case 'cascader':
      return <Location rootProps={{ defaultOpen: true, ...props }} options={{ input: true }} />
    case 'tree-select':
      return (
        <P.Root defaultOpen {...props}>
          <P.Trigger>Open</P.Trigger>
          <P.Positioner>
            <P.Popup>
              <P.Input aria-label="Search" />
              <P.Tree aria-label="Files">
                <P.Item value="apple">
                  <P.ItemContent>
                    <P.ItemText>Apple</P.ItemText>
                  </P.ItemContent>
                </P.Item>
              </P.Tree>
            </P.Popup>
          </P.Positioner>
        </P.Root>
      )
    case 'spotlight':
      return (
        <P.Root defaultOpen {...props}>
          <P.Popup>
            <P.Title>Search</P.Title>
            <P.Input />
            <P.List>
              <P.Item value="apple">Apple</P.Item>
            </P.List>
          </P.Popup>
        </P.Root>
      )
    case 'menu':
      return (
        <P.FilterProvider>
          <P.Root defaultOpen {...props}>
            <P.Trigger>Open</P.Trigger>
            <P.Positioner>
              <P.Popup>
                <P.Input aria-label="Filter" />
                <P.List>
                  <P.Item>Apple</P.Item>
                </P.List>
              </P.Popup>
            </P.Positioner>
          </P.Root>
        </P.FilterProvider>
      )
    case 'combobox':
    case 'autocomplete':
      return (
        <P.Root defaultOpen {...props}>
          <P.Input aria-label="Search" />
          <P.Positioner>
            <P.Popup>
              <P.List>
                <P.Item value="apple">Apple</P.Item>
              </P.List>
            </P.Popup>
          </P.Positioner>
        </P.Root>
      )
    case 'toolbar':
      return (
        <P.Root>
          <P.Input aria-label="Edit" {...props} />
        </P.Root>
      )
    default: {
      if (P.Control && P.Segment)
        return (
          <P.Root locale="en-US" {...props}>
            <P.Control aria-label="When">
              {P.Separator ? (
                <>
                  <P.Input type="start" />
                  <P.Separator>–</P.Separator>
                  <P.Input type="end" />
                </>
              ) : (
                <P.Input />
              )}
              <P.Trigger>Open</P.Trigger>
            </P.Control>
          </P.Root>
        )
      return (
        <P.Root aria-label="Edit" {...props}>
          <P.Input aria-label="Edit" />
        </P.Root>
      )
    }
  }
}

export const inputSelector =
  'input:not([type=hidden],[aria-hidden=true]), textarea, [contenteditable=true]'
