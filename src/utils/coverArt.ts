import botanicalNoirSrc from '../assets/images/cover_botanical_noir_1797930060882.jpg';
import blushCanopySrc from '../assets/images/cover_blush_canopy_1797930061329.jpg';
import velvetDuneSrc from '../assets/images/cover_velvet_dune_1797930062769.jpg';
import archMonolithSrc from '../assets/images/cover_arch_monolith_1797930063175.jpg';
import petalPrismSrc from '../assets/images/cover_petal_prism_1797930063386.jpg';
import sageHorizonSrc from '../assets/images/cover_sage_horizon_1797930064244.jpg';

export interface AbstractCoverVariation {
  id: string;
  label: string;
  src: string;
  /** Subtle zoom so generated editorial art fills every card edge-to-edge */
  zoomClass: string;
  gradient: [string, string];
  accent: string;
}

export const ABSTRACT_COVERS: AbstractCoverVariation[] = [
  {
    id: 'botanical-noir',
    label: 'Botanical Noir',
    src: botanicalNoirSrc,
    zoomClass: 'scale-[1.10]',
    gradient: ['#0c3525', '#d8a3ad'],
    accent: '#f7d6df',
  },
  {
    id: 'blush-canopy',
    label: 'Blush Canopy',
    src: blushCanopySrc,
    zoomClass: 'scale-[1.24]',
    gradient: ['#183c2f', '#d59ea6'],
    accent: '#fce4e8',
  },
  {
    id: 'velvet-dune',
    label: 'Velvet Dune',
    src: velvetDuneSrc,
    zoomClass: 'scale-[1.16]',
    gradient: ['#1a3529', '#c994a2'],
    accent: '#f8dde4',
  },
  {
    id: 'arch-monolith',
    label: 'Arch Monolith',
    src: archMonolithSrc,
    zoomClass: 'scale-[1.22]',
    gradient: ['#163329', '#dfb0a8'],
    accent: '#f9e5e1',
  },
  {
    id: 'petal-prism',
    label: 'Petal Prism',
    src: petalPrismSrc,
    zoomClass: 'scale-[1.20]',
    gradient: ['#103324', '#e3a8b5'],
    accent: '#fbe4ea',
  },
  {
    id: 'sage-horizon',
    label: 'Sage Horizon',
    src: sageHorizonSrc,
    zoomClass: 'scale-[1.28]',
    gradient: ['#19392a', '#e8b9c1'],
    accent: '#fff0f3',
  },
];

export function getAbstractCoverById(id?: string): AbstractCoverVariation | null {
  if (!id) return null;
  return ABSTRACT_COVERS.find((c) => c.id === id) ?? null;
}

export function pickAbstractCoverForBook(book: {
  id: string;
  title: string;
  abstractCoverId?: string;
}): AbstractCoverVariation {
  const explicit = getAbstractCoverById(book.abstractCoverId);
  if (explicit) return explicit;
  const seed = `${book.id}:${book.title}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  return ABSTRACT_COVERS[Math.abs(hash) % ABSTRACT_COVERS.length];
}

export function buildCoverProxyUrl(remoteUrl: string): string {
  return `/api/cover-proxy?url=${encodeURIComponent(remoteUrl)}`;
}
