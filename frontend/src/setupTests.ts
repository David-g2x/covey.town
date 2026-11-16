// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';
import crypto from 'crypto';

Object.defineProperty(global, 'crypto', {
  value: {
    getRandomValues: (arr: string[]) => crypto.randomBytes(arr.length),
  },
});

// jsdom does not implement window.scrollTo, which framer-motion calls while animating Chakra's
// <Collapse> (e.g. the town-creation form's AI Town Guide panel)
window.scrollTo = jest.fn();
