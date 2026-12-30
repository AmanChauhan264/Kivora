import { configureStore, createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { MobileUser } from './types';

interface AuthState {
  user: MobileUser | null;
  isRestoring: boolean;
}

const initialAuth: AuthState = {
  user: null,
  isRestoring: true,
};

const authSlice = createSlice({
  name: 'auth',
  initialState: initialAuth,
  reducers: {
    setUser(state, action: PayloadAction<MobileUser | null>) {
      state.user = action.payload;
    },
    setRestoring(state, action: PayloadAction<boolean>) {
      state.isRestoring = action.payload;
    },
  },
});

interface CheckoutDraftState {
  selectedAddressId: string | null;
  couponCode: string;
}

const initialCheckout: CheckoutDraftState = {
  selectedAddressId: null,
  couponCode: '',
};

const checkoutSlice = createSlice({
  name: 'checkout',
  initialState: initialCheckout,
  reducers: {
    setSelectedAddressId(state, action: PayloadAction<string | null>) {
      state.selectedAddressId = action.payload;
    },
    setCouponCode(state, action: PayloadAction<string>) {
      state.couponCode = action.payload;
    },
    resetCheckout(state) {
      state.couponCode = '';
    },
  },
});

export const { setUser, setRestoring } = authSlice.actions;
export const { setSelectedAddressId, setCouponCode, resetCheckout } = checkoutSlice.actions;

export const store = configureStore({
  reducer: {
    auth: authSlice.reducer,
    checkout: checkoutSlice.reducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
