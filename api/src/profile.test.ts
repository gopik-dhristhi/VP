import assert from 'node:assert/strict'
import test from 'node:test'
import { detectProfilePictureMime, profileUpdateInput, toPictureDataUrl } from './profile.js'

test('profile updates require a first name and a valid email', () => {
  const valid = profileUpdateInput.safeParse({
    firstName: '  Priya  ',
    lastName: 'Shah',
    nickname: '  Pri  ',
    email: 'priya@example.local',
    username: 'should-be-ignored',
  })
  assert.equal(valid.success, true)
  if (valid.success) {
    assert.deepEqual(valid.data, {
      firstName: 'Priya',
      lastName: 'Shah',
      nickname: 'Pri',
      email: 'priya@example.local',
    })
  }

  const withoutNickname = profileUpdateInput.safeParse({
    firstName: 'Priya',
    lastName: 'Shah',
    email: 'priya@example.local',
  })
  assert.equal(withoutNickname.success, true)
  if (withoutNickname.success) assert.equal(withoutNickname.data.nickname, '')

  assert.equal(profileUpdateInput.safeParse({ firstName: '', lastName: 'Shah', email: 'priya@example.local' }).success, false)
  assert.equal(profileUpdateInput.safeParse({ firstName: 'Priya', lastName: 'Shah', email: 'not-an-email' }).success, false)
})

test('profile pictures accept PNG, JPEG, and WebP signatures only', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
  const webp = Buffer.from('RIFF....WEBP', 'ascii')
  assert.equal(detectProfilePictureMime(png), 'image/png')
  assert.equal(detectProfilePictureMime(jpeg), 'image/jpeg')
  assert.equal(detectProfilePictureMime(webp), 'image/webp')
  assert.equal(detectProfilePictureMime(Buffer.from('not-an-image')), null)
})

test('stored profile pictures are returned as data URLs', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
  assert.equal(toPictureDataUrl(png, 'image/png'), `data:image/png;base64,${png.toString('base64')}`)
  assert.equal(toPictureDataUrl(null, 'image/png'), null)
})
