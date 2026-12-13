// ADS icons, imported in one place. The glyph files are CommonJS, and Vite 8 imports CommonJS the Node
// way from this "type": "module" package: the default import is the whole exports object, with the
// component on `.default`. Unwrapping works for either shape (dev server and production build).

import ArrowLeft from '@atlaskit/icon/core/arrow-left';
import CheckCircle from '@atlaskit/icon/core/check-circle';
import ChevronDown from '@atlaskit/icon/core/chevron-down';
import ChevronRight from '@atlaskit/icon/core/chevron-right';
import ErrorGlyph from '@atlaskit/icon/core/error';
import Information from '@atlaskit/icon/core/information';
import Warning from '@atlaskit/icon/core/warning';

const unwrap = <T>(m: T): T => (m as unknown as { default?: T }).default ?? m;

export const ArrowLeftIcon = unwrap(ArrowLeft);
export const CheckCircleIcon = unwrap(CheckCircle);
export const ChevronDownIcon = unwrap(ChevronDown);
export const ChevronRightIcon = unwrap(ChevronRight);
export const ErrorIcon = unwrap(ErrorGlyph);
export const InformationIcon = unwrap(Information);
export const WarningIcon = unwrap(Warning);
