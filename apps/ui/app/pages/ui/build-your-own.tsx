import { useEffect, useRef, useState } from 'react'
import { Tabs } from '@hamur/ui-react/tabs'
import { Island, useHead } from '@hamur/adapter-react'
import Vue from '#app/islands/vue/HoldDemo'
import Svelte from '#app/islands/svelte/HoldDemo'
import Solid from '#app/islands/solid/HoldDemo'
import Angular from '#app/islands/angular/HoldDemo'
import Controlled from '../../../../ui-examples/app/own/Controlled'
import ReactDemo from '../../../../ui-examples/app/own/React'
import { Case, CodeBlock, Section, Wall } from '../../components/parts'
import { Article } from '../../components/Shell'
import { UI_CRUMB, UiLayout, UiPager, uiLinks } from '../../components/UiLayout'
import '../../lib/own.css'

const files = import.meta.glob<string>('../../../../ui-examples/app/own/*', {
  query: '?raw', import: 'default', eager: true,
})
const islands = import.meta.glob<string>('#app/islands/*/HoldDemo.*', {
  query: '?raw', import: 'default', eager: true,
})
function source(file: string) {
  const [name, ext] = file.split('.')
  const island = islands[`#app/islands/${name.toLowerCase()}/HoldDemo.${ext}`]
  return (island ?? files['../../../../ui-examples/app/own/' + file]).trim()
}
const examples = [
  ['React', 'React.tsx', 16089],
  ['Vue', 'Vue.vue', 20311],
  ['Svelte', 'Svelte.svelte', 14653],
  ['Solid', 'Solid.tsx', 18853],
  ['Angular', 'Angular.ts', 65452],
  ['Web', 'Web.ts', 14719],
] as const
const toc = [
  { id: 'shared', label: 'Shared behavior' },
  { id: 'bind', label: 'Bind the parts' },
  { id: 'included', label: 'What you get' },
  { id: 'extend', label: 'Add a behavior' },
  { id: 'limits', label: 'When to skip it' },
  { id: 'size', label: 'Download size' },
]

function WebDemo() {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = host.current!
    let active = true
    void import('../../../../ui-examples/app/own/Web').then(({ default: example }) => {
      if (active) node.replaceChildren(example())
    })
    return () => {
      active = false
      node.replaceChildren()
    }
  }, [])
  return <div ref={host} />
}

function Demo() {
  const demos = [
    <ReactDemo />,
    <Island component={Vue} on="only" />,
    <Island component={Svelte} on="only" />,
    <Island component={Solid} on="only" />,
    <Island component={Angular} on="only" />,
    <WebDemo />,
  ]
  return (
    <Case join className="own-demos">
      {examples.map(([label], i) => (
        <div role="group" aria-label={label} key={label}>
          <div>{label === 'Web' ? 'Web component' : label}</div>
          {demos[i]}
        </div>
      ))}
    </Case>
  )
}

export default function BuildYourOwn() {
  useHead({ title: 'Build your own · UI' })
  const [selected, select] = useState(0)
  const [library, file] = examples[selected]
  return (
    <UiLayout>
      {() => (
        <div className="own-page">
          <Wall
            compact
            crumb={UI_CRUMB}
            title="Write a component once. Use it in six frameworks."
            lead="Hold Delete for 1.2 seconds with a mouse, touch, Enter or Space. Release or press Escape to cancel. This is a demo."
          >
            <Demo />
          </Wall>
          <Article toc={toc} links={uiLinks('apps/ui/app/pages/ui/build-your-own.tsx')}>
            <Section id="shared" title="Shared behavior">
              <p>
                Start with a button and a progress bar. One TypeScript file decides when to
                confirm. Each framework puts the two parts on screen. You can use this without
                importing a ready-made component.
              </p>
              <p>
                Install <code>@hamur/ui-core</code> and the renderer for your app.
                Keep this file beside the binding or adjust its import path.
              </p>
              <CodeBlock name="hold.ts" code={source('hold.ts')} lang="typescript" />
            </Section>
            <Section id="bind" title="Bind the parts">
              <Tabs.Root value={selected} onValueChange={(value) => select(Number(value))}>
                <Tabs.List className="u-tabs own-tabs" aria-label="Framework">
                  {examples.map(([name], index) => (
                    <Tabs.Tab key={name} value={index} className="u-tab">{name}</Tabs.Tab>
                  ))}
                </Tabs.List>
                <Tabs.Panel value={selected}>
                  <CodeBlock
                    name="Install"
                    lang="text"
                    code={`npm install @hamur/ui-core @hamur/ui-${library.toLowerCase()}`}
                  />
                  <CodeBlock
                    name={file}
                    lang={file.endsWith('.ts') ? 'typescript' : file.split('.')[1]}
                    code={source(file)}
                  />
                  <p>
                    {library === 'Web' ? (
                      <>Append <code>example()</code> to a container. Set <code>onConfirm</code> on the returned element.</>
                    ) : library === 'Angular' ? (
                      <>Use the directives in your template. Listen for <code>(confirm)</code> on the button.</>
                    ) : library === 'Vue' ? (
                      <>Mount the component and listen for <code>@confirm</code>.</>
                    ) : (
                      <>Pass the action to the component as <code>onConfirm</code>.</>
                    )}
                  </p>
                </Tabs.Panel>
              </Tabs.Root>
            </Section>
            <Section id="included" title="What you get">
              <p>
                <strong>Typed options.</strong> The file declares <code>duration</code> in
                milliseconds, <code>disabled</code> as a boolean and <code>onConfirm</code> as a function.
                The timer stops when the component unmounts.
              </p>
              <p>
                <strong>Controlled or uncontrolled.</strong> The examples above keep their own
                state. Pass <code>confirmed</code> and <code>onConfirmedChange</code> to store the
                result in a React parent instead.
              </p>
              <p>
                <strong>Event handlers.</strong> The React example supplies its own button through
                <code> render</code>. Its pointer handler focuses the button. The shared handler
                still starts the timer.
              </p>
              <div className="own-controlled"><Controlled /></div>
              <CodeBlock name="Controlled.tsx" code={source('Controlled.tsx')} lang="tsx" />
              <p>
                <strong>Styling.</strong> Watch <code>data-holding</code> appear when you press.
                After the timer finishes, <code>data-confirmed</code> takes its place. The progress
                bar stays still when you prefer reduced motion.
              </p>
              <CodeBlock name="hold.css" lang="css" code={source('hold.css')} />
              <p>
                <strong>Server rendering.</strong> Each of the five frameworks rendered the button
                and progress part on the server. For web components, use <code>renderAttributes</code> from
                <code> @hamur/ui-web/server</code> for each part in your HTML template.
              </p>
            </Section>
            <Section id="extend" title="Add a behavior">
              <p>
                Already have a component? Add a behavior to its root. Use <code>busyHold</code> in
                place of <code>hold</code> to mark the button busy while you hold it.
              </p>
              <CodeBlock name="extend.ts" code={source('extend.ts')} lang="typescript" />
            </Section>
            <Section id="limits" title="When to skip it">
              <p>
                For one framework, a normal component is often simpler. The bindings still differ.
                Angular needs explicit host attributes. Web components use the attribute as an
                initial value. The <a href="/ui/agents">agent bridge</a> has no entry for a custom button.
              </p>
              <p>
                We checked the examples against 0.9.0 with <code>skipLibCheck</code>. If you check
                dependency declarations too, that release reports a type error in
                <code> calendar.d.ts</code>.
              </p>
              <p>
                A timed hold can be hard to sustain. For a real delete action, offer a second way
                to confirm without a timer.
              </p>
            </Section>
            <Section id="size" title="Download size">
              <p>
                Each build includes the shared file, the kernel and one renderer with its binding.
                We bundled version 0.9.0 with esbuild 0.28.2, minified for production and measured
                gzip bytes. These numbers exclude framework runtimes and CSS.
              </p>
              <table>
                <thead><tr><th>Renderer</th><th>Gzip bytes</th></tr></thead>
                <tbody>
                  {examples.map(([name, , bytes]) => (
                    <tr key={name}><td>{name}</td><td>{bytes.toLocaleString('en-US')}</td></tr>
                  ))}
                </tbody>
              </table>
            </Section>
            <UiPager prev={{ href: '/ui/installation', label: 'Installation' }}
              next={{ href: '/ui/theming', label: 'Theming' }} />
          </Article>
        </div>
      )}
    </UiLayout>
  )
}
