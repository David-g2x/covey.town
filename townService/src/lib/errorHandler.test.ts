import Express from 'express';
import { mock, MockProxy } from 'jest-mock-extended';
import { ValidateError } from 'tsoa';
import errorHandler from './errorHandler';
import InvalidParametersError from './InvalidParametersError';

describe('errorHandler', () => {
  let res: MockProxy<Express.Response>;
  let req: MockProxy<Express.Request>;
  let next: jest.Mock;

  beforeEach(() => {
    req = mock<Express.Request>();
    res = mock<Express.Response>();
    // Express responses are chainable: res.status(400).json(...)
    res.status.mockReturnValue(res);
    res.json.mockReturnValue(res);
    next = jest.fn();
  });

  it('Maps InvalidParametersError to 400, not 500', () => {
    errorHandler(
      new InvalidParametersError('Invalid password or update values specified'),
      req,
      res,
      next,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      message: 'Invalid password or update values specified',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('Maps a tsoa ValidateError to 422 with its field details', () => {
    const fields = { 'requestBody.name': { message: 'too long' } };
    errorHandler(new ValidateError(fields, 'Validation Failed'), req, res, next);
    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.json).toHaveBeenCalledWith({ message: 'Validation Failed', details: fields });
  });

  it('Maps any other Error to 500 without leaking its message', () => {
    // This path logs the error on purpose; keep it out of the test output
    const trace = jest.spyOn(console, 'trace').mockImplementation(() => {});
    try {
      errorHandler(new Error('database password is hunter2'), req, res, next);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ message: 'Internal Server Error' });
      expect(trace).toHaveBeenCalled();
    } finally {
      trace.mockRestore();
    }
  });

  it('Passes a non-Error value on to the next handler', () => {
    errorHandler('not an error', req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });
});
