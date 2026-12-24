import { createContext, useContext } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextInputProps, type TextProps, type TextStyle } from 'react-native';
import { withBrandFont } from './font';

const Nested = createContext(false);

/** Uygulamanın metin bileşeni: web ile aynı yazı tipi (marka-10). Ekranlarda `react-native` Text yerine bu kullanılır. */
export function Text({ style, children, ...rest }: TextProps) {
  const nested = useContext(Nested);
  return (
    <RNText {...rest} style={withBrandFont((StyleSheet.flatten(style) ?? {}) as TextStyle, nested)}>
      {nested ? children : <Nested.Provider value>{children}</Nested.Provider>}
    </RNText>
  );
}

export function TextInput({ style, ...rest }: TextInputProps & { ref?: React.Ref<React.ComponentRef<typeof RNTextInput>> }) {
  return <RNTextInput {...rest} style={withBrandFont((StyleSheet.flatten(style) ?? {}) as TextStyle)} />;
}
