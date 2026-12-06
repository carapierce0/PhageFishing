// Runs the genome scan off the main thread so the page stays responsive.
import { computeTracks } from './genomeTracks'

self.onmessage = (e: MessageEvent<{ id: string; seq: string }[]>) => {
  self.postMessage(computeTracks(e.data))
}
