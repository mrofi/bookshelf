import 'fake-indexeddb/auto';
import { Blob as NodeBlob } from 'node:buffer';

// jsdom's Blob cannot survive structuredClone (fake-indexeddb turns it into `{}`) and lacks
// arrayBuffer()/stream(). Node's Blob has both and matches real-browser behaviour.
globalThis.Blob = NodeBlob as unknown as typeof Blob;
