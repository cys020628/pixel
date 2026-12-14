// Colors shared by the pixel stage and the words under it.

export const C = {
  main: 0xd97757,
  read: 0x4aa3ff,
  edit: 0xffc83d,
  done: 0x3ddc84,
  error: 0xff5d5d,
  dim: 0x6b7385,
}

const AGENTS = [0xb48cff, 0x5cc8ff, 0xff8fc7, 0xa8e063, 0x4fd6c4, 0xffd166]

/** 0 is the main loop; each subagent keeps one color on the stage and in the list. */
export const agentColor = (num: number): number => (num === 0 ? C.main : (AGENTS[(num - 1) % AGENTS.length] as number))

export const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`
