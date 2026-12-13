// ADS icons, imported in one place. The glyph files (`@atlaskit/icon/core/*`) are CommonJS, so this
// package must not be `"type": "module"`: Vite 8 would then import them the Node way, and because the
// bundle shares one copy of each glyph, Atlaskit's own components (the date picker's calendar) would get
// the exports object instead of the icon and crash. test/uiPackage.test.ts guards this.

export { default as ArrowLeftIcon } from '@atlaskit/icon/core/arrow-left';
export { default as CheckCircleIcon } from '@atlaskit/icon/core/check-circle';
export { default as ChevronDownIcon } from '@atlaskit/icon/core/chevron-down';
export { default as ChevronRightIcon } from '@atlaskit/icon/core/chevron-right';
export { default as ErrorIcon } from '@atlaskit/icon/core/error';
export { default as InformationIcon } from '@atlaskit/icon/core/information';
export { default as WarningIcon } from '@atlaskit/icon/core/warning';
