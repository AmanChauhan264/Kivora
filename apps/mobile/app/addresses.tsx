import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDispatch } from 'react-redux';
import { mobileApi } from '../src/api';
import { setSelectedAddressId } from '../src/store';
import type { Address } from '../src/types';
import { KBadge, KButton, KErrorBox, KInput } from '../src/components/ui';
import { theme } from '../src/theme';

export default function AddressesScreen() {
  const qc = useQueryClient();
  const dispatch = useDispatch();
  const [recipientName, setRecipientName] = useState('');
  const [phone, setPhone] = useState('');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['mobile-addresses'],
    queryFn: () => mobileApi.get<Address[]>('/addresses'),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      mobileApi.post('/addresses', {
        recipientName: recipientName.trim(),
        phone: phone.trim(),
        street: street.trim(),
        city: city.trim(),
        state: state.trim(),
        postalCode: postalCode.trim(),
        isDefault: (list.data?.length ?? 0) === 0,
      }),
    onSuccess: () => {
      setRecipientName('');
      setPhone('');
      setStreet('');
      setCity('');
      setState('');
      setPostalCode('');
      setErrMsg(null);
      void qc.invalidateQueries({ queryKey: ['mobile-addresses'] });
    },
    onError: (err) => setErrMsg(err instanceof Error ? err.message : 'Failed to save address'),
  });

  const setDefault = useMutation({
    mutationFn: (id: string) => mobileApi.post(`/addresses/${id}/default`, {}),
    onSuccess: (_d, id) => {
      dispatch(setSelectedAddressId(id));
      void qc.invalidateQueries({ queryKey: ['mobile-addresses'] });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => mobileApi.delete(`/addresses/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mobile-addresses'] }),
  });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      {(list.data ?? []).map((addr) => (
        <View key={addr.id} style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.name}>{addr.recipientName}</Text>
            {addr.isDefault ? <KBadge status="ACTIVE" label="Default" /> : null}
          </View>
          <Text style={styles.text}>
            {addr.street}, {addr.city}, {addr.state} {addr.postalCode}
          </Text>
          <Text style={styles.text}>Phone: {addr.phone}</Text>
          <View style={styles.actions}>
            {!addr.isDefault ? (
              <Pressable onPress={() => setDefault.mutate(addr.id)}>
                <Text style={styles.link}>Set Default</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => remove.mutate(addr.id)}>
              <Text style={[styles.link, { color: theme.colors.danger }]}>Delete</Text>
            </Pressable>
          </View>
        </View>
      ))}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Add New Address</Text>
        {errMsg ? <KErrorBox message={errMsg} /> : null}
        <KInput label="Recipient Name" value={recipientName} onChangeText={setRecipientName} />
        <KInput label="Phone" keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
        <KInput label="Street Address" value={street} onChangeText={setStreet} />
        <KInput label="City" value={city} onChangeText={setCity} />
        <KInput label="State" value={state} onChangeText={setState} />
        <KInput
          label="Postal Code"
          keyboardType="numeric"
          value={postalCode}
          onChangeText={setPostalCode}
        />
        <KButton
          title="Save Address"
          loading={addMutation.isPending}
          onPress={() => addMutation.mutate()}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 12, paddingBottom: 36 },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 16,
    gap: 8,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontFamily: theme.fonts.bold, fontSize: 16, color: theme.colors.brown },
  text: { fontFamily: theme.fonts.regular, fontSize: 13, color: theme.colors.brownMuted },
  actions: { flexDirection: 'row', gap: 16, marginTop: 4 },
  link: { fontFamily: theme.fonts.bold, fontSize: 13, color: theme.colors.brown },
  sectionTitle: { fontFamily: theme.fonts.bold, fontSize: 17, color: theme.colors.brown },
});
