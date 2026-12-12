import { Image } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { control } from '../theme'

// Paths from the PWA's src/components/Icons.tsx.
const paths = {
  treino: 'M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11',
  dieta: 'M7 3v6a2 2 0 0 0 4 0V3M9 11v10M17 3c-2.2 1.6-3 4-3 7h3v11',
  corpo: 'M3 12h4l3-8 4 16 3-8h4',
  noticias: 'M4 5h13v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2V5zm13 4h3v10a2 2 0 0 1-2 2M8 9h5M8 13h5M8 17h3',
  onibus: 'M5 6a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v10a2 2 0 0 1-2 2v2h-2v-2H9v2H7v-2a2 2 0 0 1-2-2V6zm0 6h14M8.5 15h.01M15.5 15h.01',
  faculdade: 'M3 9.5 12 4l9 5.5-9 5.5-9-5.5zm3.5 2.2V17c3.5 2.5 7.5 2.5 11 0v-5.3M21 10v6',
  gastos: 'M4 8.5A2.5 2.5 0 0 1 6.5 6H20v14H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h12M20 11h-4a2 2 0 0 0 0 4h4M16 13h.01',
  config: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  hoje: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  chevronRight: 'm9 6 6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
} as const

export type IconName = keyof typeof paths | 'assistente'

export function Icon({ name, color, size = control.iconSize, strokeWidth = 1.8 }: {
  name: IconName
  color: string
  size?: number
  strokeWidth?: number
}) {
  if (name === 'assistente') {
    return <Image source={require('../../assets/logo-transparent.png')}
      resizeMode="contain" accessible={false} style={{ width: size, height: size }} />
  }
  return <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
    <Path d={paths[name]} fill="none" stroke={color} strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
}
