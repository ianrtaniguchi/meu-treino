import { useState } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg'
import { selectionAsync } from 'expo-haptics'
import { control, radius, space, type, useTheme } from '../theme'
import { navigateTab, tabLabels, type Tab } from '../nav'
import { Icon } from './Icon'

export function BottomNav({ active, shortcuts }: { active?: Tab; shortcuts: Tab[] }) {
  const c = useTheme()
  const { bottom, left, right } = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const [focused, setFocused] = useState<Tab>()
  const tabs: Tab[] = [...shortcuts.slice(0, 2), 'assistente', ...shortcuts.slice(2)]
  return <View accessibilityRole="tablist" accessibilityLabel="Navegação principal"
    style={[styles.bar, {
      backgroundColor: c.tabbarBg, borderColor: c.tabbarBorder,
      marginBottom: Math.max(bottom, space[2]),
      width: Math.min(width - left - right - 2 * space[2], 440),
    }]}>
    {tabs.map(name => {
      const selected = name === active
      const assistant = name === 'assistente'
      return <Pressable key={name} accessibilityRole="tab" accessibilityLabel={tabLabels[name]}
        accessibilityState={{ selected }} onFocus={() => setFocused(name)}
        onBlur={() => setFocused(previous => previous === name ? undefined : previous)}
        onPress={() => {
          if (!selected) navigateTab(name)
          void selectionAsync().catch(() => {})
        }}
        style={({ pressed }) => [styles.tab, {
          backgroundColor: selected && !assistant ? (pressed ? c.lensBgPress : c.lensBg) : 'transparent',
          borderColor: selected && !assistant ? c.lensBorder : 'transparent',
          outlineColor: focused === name ? c.text : 'transparent', outlineWidth: control.focusRing,
        }]}>
        {assistant ? <View style={[styles.orb, {
          borderColor: selected ? c.accent : c.aiOrbBorder,
          transform: [{ translateY: control.orbSize * (selected ? -0.18 : -0.14) }],
        }]}>
          <Svg width="100%" height="100%" viewBox="0 0 42 42" style={StyleSheet.absoluteFill} accessible={false}>
            <Defs>
              <LinearGradient id="orb" x1="30%" y1="0%" x2="60%" y2="100%">
                {c.orbStops.map(stop => <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
              </LinearGradient>
            </Defs>
            <Circle cx={21} cy={21} r={21} fill="url(#orb)" />
          </Svg>
          <Icon name="assistente" size={control.orbSize - 2.5} color={c.accentLight} />
        </View> : <>
          <Icon name={name} size={22} strokeWidth={selected ? 1.95 : 1.75}
            color={selected ? c.accent : c.tabbarIconIdle} />
          {selected && <Text allowFontScaling style={[styles.label, { color: c.accentText }]}>{tabLabels[name]}</Text>}
        </>}
      </Pressable>
    })}
  </View>
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row', minHeight: control.tabBarHeight, padding: 5,
    alignSelf: 'center', alignItems: 'stretch', borderRadius: radius.pill, borderWidth: 1, marginTop: space[1],
  },
  tab: {
    flex: 1, minWidth: control.touchTarget, minHeight: control.touchTarget, alignItems: 'center',
    justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, paddingHorizontal: 1,
  },
  orb: {
    width: control.orbSize, height: control.orbSize, borderRadius: radius.pill, borderWidth: 1.25,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  label: { fontFamily: type.sansSemibold, fontSize: type.tabLabel, textAlign: 'center' },
})
