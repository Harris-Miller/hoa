import { ImageLightbox } from './ImageLightbox.tsx';

const meta = { title: 'Components/ImageLightbox' };
export default meta;

const noop = () => undefined;
const src = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#7c8cf8"/><circle cx="320" cy="200" r="120" fill="#fff"/></svg>',
)}`;

export const Named = () => <ImageLightbox name="screenshot.png" onClose={noop} open src={src} />;
export const Unnamed = () => <ImageLightbox onClose={noop} open src={src} />;
