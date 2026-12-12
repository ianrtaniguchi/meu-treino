import type { ExpoConfig } from 'expo/config'

const googleClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim()
const reversedGoogleId = googleClientId?.split('.').reverse().join('.')

export default {
  name: 'Meu Treino',
  slug: 'meu-treino-ios',
  version: '1.0.0',
  platforms: ['ios'],
  scheme: 'meutreino',
  icon: '../assets/branding/logo-square.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'dev.taniguchi.meutreino',
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    ['expo-notifications', { enableRemoteNotifications: false, enableBackgroundRemoteNotifications: false }],
    ['expo-splash-screen', { image: '../assets/branding/logo-transparent.png', imageWidth: 128, backgroundColor: '#0b0d11' }],
    ['expo-maps', { requestLocationPermission: true, locationPermission: 'Encontrar pontos de ônibus próximos de você.' }],
    ['expo-speech-recognition', { microphonePermission: 'Usar o microfone para conversar com a Iris.', speechRecognitionPermission: 'Reconhecer o que você diz à Iris.' }],
    ['expo-local-authentication', { faceIDPermission: 'Usar o Face ID para desbloquear o Meu Treino.' }],
    ['expo-audio', { microphonePermission: 'Gravar sua mensagem para o Assistente.', enableBackgroundPlayback: false, enableBackgroundRecording: false }],
    ['expo-image-picker', { photosPermission: 'Anexar uma foto ao Assistente.', cameraPermission: 'Tirar uma foto para o Assistente.' }],
    ...(reversedGoogleId ? [['@react-native-google-signin/google-signin', { iosUrlScheme: reversedGoogleId }] as [string, object]] : []),
  ],
} satisfies ExpoConfig
