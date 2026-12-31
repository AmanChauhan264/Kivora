import React from 'react';
import { describe, expect, it } from 'vitest';
import { Input, Select, Textarea } from '../src/components/ui';

const FORWARD_REF_TYPE = Symbol.for('react.forward_ref');

describe('Admin Web form ref forwarding regression', () => {
  it('wraps Input, Textarea, and Select in React.forwardRef so React Hook Form register() binds DOM refs', () => {
    expect((Input as unknown as { $$typeof?: symbol }).$$typeof).toBe(FORWARD_REF_TYPE);
    expect((Textarea as unknown as { $$typeof?: symbol }).$$typeof).toBe(FORWARD_REF_TYPE);
    expect((Select as unknown as { $$typeof?: symbol }).$$typeof).toBe(FORWARD_REF_TYPE);
  });

  it('passes ref cleanly through rendered Input element props', () => {
    const emailRef = React.createRef<HTMLInputElement>();
    const el = React.createElement(Input, {
      ref: emailRef,
      label: 'Administrator Email',
      name: 'email',
      type: 'email',
    });
    expect(el.ref).toBe(emailRef);
  });
});
