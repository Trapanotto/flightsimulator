import assert from 'node:assert/strict'
import test from 'node:test'
import type { Tier } from '../src/core/contracts.ts'
import { classify, type Device } from '../src/core/quality.ts'

const phone = { touch: true, memory: 8, cores: 8, edge: 412 }
const iphone = { touch: true, memory: 8, cores: 4, edge: 390 }
const ipad = { touch: true, memory: 8, cores: 6, edge: 820 }
const desktop = { touch: false, memory: 8, cores: 8, edge: 900 }
const d3d = (name: string) => `ANGLE (Vendor, ${name} Direct3D11 vs_5_0 ps_5_0, D3D11)`

const cases: [string, Device, Tier][] = [
  // iPhones and iPads: Safari only says "Apple GPU".
  ['Apple GPU', iphone, 1],
  ['Apple GPU', { ...iphone, edge: 402 }, 1],
  ['Apple GPU', { ...iphone, edge: 440 }, 1],
  ['Apple GPU', { ...iphone, edge: 375 }, 0],
  ['Apple GPU', { ...iphone, edge: 414 }, 0],
  ['Apple GPU', ipad, 1],
  ['Apple GPU', { ...ipad, edge: 744 }, 1],
  ['Apple GPU', { ...ipad, edge: 768 }, 0],
  ['Apple GPU', { ...ipad, edge: 834, cores: 8 }, 2],
  ['Apple GPU', { ...ipad, edge: 1024, cores: 8 }, 2],
  // Android
  ['Adreno (TM) 619', phone, 0],
  ['Adreno (TM) 660', phone, 0],
  ['Adreno (TM) 710', phone, 0],
  ['Adreno (TM) 730', phone, 1],
  ['ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)', phone, 1],
  ['Adreno (TM) 750', { ...phone, memory: 2 }, 0],
  ['Adreno (TM) 830', phone, 1],
  ['Adreno (TM) 810', phone, 0],
  ['Mali-G57', phone, 0],
  ['Mali-G78', phone, 0],
  ['Mali-G615 MC2', phone, 0],
  ['Mali-G715', phone, 1],
  ['Mali-G720-Immortalis MC12', phone, 1],
  ['Samsung Xclipse 940', phone, 1],
  ['PowerVR Rogue GE8320', phone, 0],
  // Computers
  ['Google SwiftShader', desktop, 0],
  ['llvmpipe (LLVM 15.0.7, 256 bits)', desktop, 0],
  [d3d('Microsoft Basic Render Driver'), desktop, 0],
  [d3d('Intel(R) HD Graphics 4000'), desktop, 0],
  [d3d('Intel(R) UHD Graphics 620 (0x00003EA0)'), desktop, 1],
  [d3d('Intel(R) UHD Graphics 620 (0x00003EA0)'), { ...desktop, memory: 4 }, 0],
  [d3d('Intel(R) Iris(R) Xe Graphics'), desktop, 1],
  ['Mesa Intel(R) Xe Graphics (TGL GT2)', desktop, 1],
  [d3d('Intel(R) Arc(TM) Graphics'), desktop, 1],
  [d3d('Intel(R) Arc(TM) 140V GPU (16GB)'), desktop, 1],
  [d3d('Intel(R) Arc(TM) A370M Graphics'), desktop, 2],
  [d3d('Intel(R) Arc(TM) A770 Graphics'), desktop, 3],
  [d3d('Intel(R) Arc(TM) B580 Graphics'), desktop, 3],
  [d3d('AMD Radeon(TM) Graphics'), desktop, 1],
  [d3d('AMD Radeon(TM) Vega 8 Graphics'), desktop, 1],
  [d3d('AMD Radeon 780M Graphics'), desktop, 1],
  [d3d('Radeon RX 580 Series'), desktop, 2],
  [d3d('AMD Radeon RX 6700 XT'), desktop, 3],
  [d3d('AMD Radeon RX 7900 XTX'), desktop, 3],
  [d3d('NVIDIA GeForce GT 710'), desktop, 0],
  [d3d('NVIDIA GeForce MX250'), desktop, 1],
  [d3d('NVIDIA GeForce GTX 750 Ti'), desktop, 1],
  [d3d('NVIDIA GeForce GTX 1060 6GB'), desktop, 2],
  ['GeForce GTX 980, or similar', desktop, 2],
  [d3d('NVIDIA GeForce RTX 3060 Laptop GPU'), desktop, 3],
  [d3d('NVIDIA GeForce RTX 4090'), desktop, 3],
  ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', desktop, 2],
  ['ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)', desktop, 2],
  ['ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)', desktop, 3],
  ['Apple GPU', desktop, 2],
  ['Apple GPU', { ...desktop, cores: 4 }, 1],
  ['ANGLE (Intel Inc., Intel(R) Iris(TM) Plus Graphics 655, OpenGL 4.1)', desktop, 1],
  ['something unknown', desktop, 1],
]

test('graphics tier from GPU names', () => {
  for (const [name, device, tier] of cases)
    assert.equal(classify(name, device), tier, `${name} ${JSON.stringify(device)}`)
})
