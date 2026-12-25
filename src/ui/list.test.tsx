import { fireEvent, render, screen, within } from '@testing-library/react-native'
import { Pressable, Text } from 'react-native'

import { ListRow } from '@/ui/list'

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))

const more = (onPress = jest.fn()) => <Pressable accessibilityRole="button" accessibilityLabel="More for Alpha" onPress={onPress} />

describe('ListRow', () => {
  it('keeps a menu outside the row’s button, so screen readers reach both, and each press does its own thing', async () => {
    const [play, open] = [jest.fn(), jest.fn()]
    await render(<ListRow title="Alpha" onPress={play} trailing={<Text>3:20</Text>} menu={more(open)} />)
    const row = screen.getByRole('button', { name: 'Alpha 3:20' })
    expect(within(row).queryByLabelText('More for Alpha')).toBeNull()
    expect(within(row).getByText('3:20')).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('More for Alpha'))
    expect([play.mock.calls.length, open.mock.calls.length]).toEqual([0, 1])
    await fireEvent.press(row)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('leaves rows without a menu as they were, and shows a menu on a row that is not pressable', async () => {
    await render(
      <>
        <ListRow title="Beta" onPress={jest.fn()} trailing={more()} />
        <ListRow title="Gamma" menu={<Text>menu</Text>} />
      </>,
    )
    expect(within(screen.getByRole('button', { name: /Beta/ })).getByLabelText('More for Alpha')).toBeTruthy()
    expect(screen.getByText('menu')).toBeTruthy()
  })
})
