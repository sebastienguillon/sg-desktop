import { TestBed } from '@angular/core/testing';
import { createDesktopToken, ipcErrorMessage, revealLabel } from './desktop';

interface SampleBridge {
  readonly version: string;
}

declare global {
  interface Window {
    readonly kitSampleBridge?: SampleBridge;
  }
}

describe('createDesktopToken', () => {
  const token = createDesktopToken('kitSampleBridge', 'Sample App');

  afterEach(() => {
    Reflect.deleteProperty(window, 'kitSampleBridge');
  });

  it('gives the bridge the preload script exposes', () => {
    const bridge: SampleBridge = { version: '1.0' };
    Object.defineProperty(window, 'kitSampleBridge', { value: bridge, configurable: true });

    expect(TestBed.inject(token)).toBe(bridge);
  });

  it('says where the app must run when the bridge is missing', () => {
    expect(() => TestBed.inject(token)).toThrow(
      'Sample App must run inside its Electron shell (window.kitSampleBridge is missing).',
    );
  });
});

describe('ipcErrorMessage', () => {
  it('leaves out the channel Electron names before an error thrown in the main process', () => {
    expect(
      ipcErrorMessage(new Error("Error invoking remote method 'copy': Error: The disk is full.")),
    ).toBe('The disk is full.');
    expect(ipcErrorMessage(new Error("Error invoking remote method 'copy': Refused"))).toBe(
      'Refused',
    );
  });

  it('keeps any other message as it is', () => {
    expect(ipcErrorMessage(new Error('Not found'))).toBe('Not found');
    expect(ipcErrorMessage('Canceled')).toBe('Canceled');
  });
});

describe('revealLabel', () => {
  it('names the file manager of each platform', () => {
    expect(revealLabel('darwin')).toBe('Show in Finder');
    expect(revealLabel('win32')).toBe('Show in Explorer');
    expect(revealLabel('linux')).toBe('Show in folder');
  });
});
