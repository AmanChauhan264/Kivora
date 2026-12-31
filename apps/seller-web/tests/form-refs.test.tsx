import React from 'react';
import { describe, expect, it } from 'vitest';
import { sellerRegisterSchema } from '@kivora/validation';
import { Input, Select, Textarea } from '../src/components/ui';

const FORWARD_REF_TYPE = Symbol.for('react.forward_ref');

describe('Seller Web form ref forwarding & validation regression', () => {
  it('wraps Input, Textarea, and Select in React.forwardRef so React Hook Form register() binds DOM refs', () => {
    expect((Input as unknown as { $$typeof?: symbol }).$$typeof).toBe(FORWARD_REF_TYPE);
    expect((Textarea as unknown as { $$typeof?: symbol }).$$typeof).toBe(FORWARD_REF_TYPE);
    expect((Select as unknown as { $$typeof?: symbol }).$$typeof).toBe(FORWARD_REF_TYPE);
  });

  it('passes ref cleanly through rendered element props', () => {
    const inputRef = React.createRef<HTMLInputElement>();
    const el = React.createElement(Input, {
      ref: inputRef,
      label: 'First name',
      name: 'firstName',
    });
    expect(el.ref).toBe(inputRef);
  });

  it('matches backend @kivora/validation sellerRegisterSchema (including required PAN & optional gstin)', () => {
    expect(
      sellerRegisterSchema.safeParse({
        firstName: 'Aarav',
        lastName: 'Verma',
        storeName: 'Terracotta Studio',
        email: 'aarav@terracotta.example.com',
        password: 'StrongPassword123',
        panNumber: 'ABCDE1234F',
      }).success
    ).toBe(true);

    const missingPan = sellerRegisterSchema.safeParse({
      firstName: 'Aarav',
      lastName: 'Verma',
      storeName: 'Terracotta Studio',
      email: 'aarav@terracotta.example.com',
      password: 'StrongPassword123',
    });
    expect(missingPan.success).toBe(false);
    if (!missingPan.success) {
      expect(missingPan.error.issues.map((i) => i.path[0])).toContain('panNumber');
    }

    const missing = sellerRegisterSchema.safeParse({
      firstName: '',
      lastName: '',
      storeName: '',
      email: '',
      password: '',
      panNumber: '',
    });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      const fieldNames = missing.error.issues.map((i) => i.path[0]);
      expect(fieldNames).toContain('firstName');
      expect(fieldNames).toContain('lastName');
      expect(fieldNames).toContain('storeName');
      expect(fieldNames).toContain('email');
      expect(fieldNames).toContain('password');
      expect(fieldNames).toContain('panNumber');
    }
  });
});
