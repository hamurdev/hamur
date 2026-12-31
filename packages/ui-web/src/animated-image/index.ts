import {
  animatedImagePrimitive,
  animatedImageTags,
  bindAnimatedImagePicture,
} from '@hamur/ui-dom/animated-image'
import { getClipboardTriggerText } from '@hamur/ui-dom/clipboard'
import { keyOf } from '../internals/composite'
import { changeEvents } from '../internals/events'
import { defineParts } from '../internals/primitive'

const parts = defineParts(animatedImagePrimitive, animatedImageTags, {
  native: ['picture', 'source'],
  parts: {
    playControl: {
      options: (host) => ({
        key: keyOf(host),
        text: getClipboardTriggerText(host.firstElementChild ?? host),
      }),
    },
    // Its loading status is a `loadingstatuschange` event.
    image: {
      rebind: true,
      options: (host) => changeEvents(host, ['loadingStatus']),
      target: (host) => host.querySelector('img'),
      bind: (element, instance, { host }) =>
        bindAnimatedImagePicture(element, instance, host.getAttribute('still-src')),
    },
    // The author writes no canvas: `<hamur-animated-image-still>` holds the one the part adds.
    still: {
      target(host) {
        host.style.display = 'contents'
        return (
          host.querySelector('canvas') ??
          host.appendChild(host.ownerDocument.createElement('canvas'))
        )
      },
    },
  },
})

/**
 * An animated image with a control that stops it: `<hamur-animated-image>` and its parts. The
 * Image wraps your `<img>` and takes `src`, `still-src`, `src-set` and `sizes`.
 */
export const AnimatedImage = {
  Root: parts.Root,
  PlayControl: parts.PlayControl,
  Image: parts.Image,
  Still: parts.Still,
}
