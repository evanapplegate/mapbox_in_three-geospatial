/// <reference types="vite/types/importMeta.d.ts" />

import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { SMAA, ToneMapping } from '@react-three/postprocessing'
import type { StoryFn } from '@storybook/react-vite'
import type { GlobeControls as GlobeControlsImpl } from '3d-tiles-renderer'
import { GlobeControls } from '3d-tiles-renderer/r3f'
import {
  EffectMaterial,
  type EffectComposer as EffectComposerImpl
} from 'postprocessing'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FC
} from 'react'
import * as THREE from 'three'

import { TilesRenderer, TilesPlugin } from '3d-tiles-renderer/r3f'
import { XYZTilesPlugin } from '3d-tiles-renderer/plugins'

import {
  AerialPerspective,
  Atmosphere,
  Sky,
  SkyLight,
  Stars,
  SunLight,
  type AtmosphereApi
} from '@takram/three-atmosphere/r3f'
import type { CloudsEffect } from '@takram/three-clouds'
import { Clouds } from '@takram/three-clouds/r3f'
import { Geodetic, PointOfView, radians } from '@takram/three-geospatial'
import {
  Depth,
  Dithering,
  LensFlare,
  Normal
} from '@takram/three-geospatial-effects/r3f'

import { EffectComposer } from '../helpers/EffectComposer'
import { Stats } from '../helpers/Stats'
import { useControls } from '../helpers/useControls'
import { useLocalDateControls } from '../helpers/useLocalDateControls'
import { useToneMappingControls } from '../helpers/useToneMappingControls'
import { useCloudsControls } from '../clouds/helpers/useCloudsControls'

// Decode Mapbox terrain-rgb elevation from RGB values
// Formula: height = -10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)
function decodeTerrainRGB(r: number, g: number, b: number): number {
  return -10000 + (r * 256 * 256 + g * 256 + b) * 0.1
}

// Load terrain tile and return elevation data
async function loadTerrainTile(
  x: number, 
  y: number, 
  z: number, 
  token: string
): Promise<Float32Array | null> {
  const url = `https://api.mapbox.com/v4/mapbox.terrain-rgb/${z}/${x}/${y}@2x.pngraw?access_token=${token}`
  
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    
    const blob = await response.blob()
    const bitmap = await createImageBitmap(blob)
    
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const { data, width, height } = imageData
    
    const elevations = new Float32Array(width * height)
    for (let i = 0; i < width * height; i++) {
      const r = data[i * 4]
      const g = data[i * 4 + 1]
      const b = data[i * 4 + 2]
      elevations[i] = decodeTerrainRGB(r, g, b)
    }
    
    return elevations
  } catch (e) {
    console.error('Failed to load terrain tile:', e)
    return null
  }
}

// Convert lat/lon to tile coordinates
function latLonToTile(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom)
  const x = Math.floor((lon + 180) / 360 * n)
  const latRad = lat * Math.PI / 180
  const y = Math.floor((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2 * n)
  return { x, y }
}

// Get tile bounds in lat/lon
function getTileBounds(x: number, y: number, z: number): { 
  north: number; south: number; east: number; west: number 
} {
  const n = Math.pow(2, z)
  const west = x / n * 360 - 180
  const east = (x + 1) / n * 360 - 180
  const north = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI
  const south = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1) / n))) * 180 / Math.PI
  return { north, south, east, west }
}

function normalizeMapboxStyleId(style: string): string {
  // Accept:
  // - "mapbox://styles/{user}/{styleId}"
  // - "{user}/{styleId}"
  // - "mapbox/satellite-v9" (also valid in styles API)
  const trimmed = style.trim()
  const match = trimmed.match(/^mapbox:\/\/styles\/([^/]+\/[^/?#]+)(?:[/?#].*)?$/i)
  if (match) return match[1]
  return trimmed
}

function mapboxStyleTileUrl(style: string, token: string): string {
  const styleId = normalizeMapboxStyleId(style)
  return `https://api.mapbox.com/styles/v1/${styleId}/tiles/{z}/{x}/{y}@2x?access_token=${token}`
}

// REMOVED: Custom geodeticToECEF function - use Geodetic class from library instead for WGS84 compliance

// Component for terrain mesh around a location
const MapboxTerrainMesh: FC<{
  mapboxToken: string
  basemapStyle: string
  centerLat: number
  centerLon: number
  terrainExaggeration: number
  terrainAltitudeOffset: number
  terrainSize: number
  terrainZoom?: number
  textureZoom?: number
}> = ({
  mapboxToken,
  basemapStyle,
  centerLat,
  centerLon,
  terrainExaggeration,
  terrainAltitudeOffset,
  terrainSize,
  terrainZoom = 12,
  textureZoom
}) => {
  const meshRef = useRef<THREE.Mesh>(null)
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(null)
  const [satelliteTexture, setSatelliteTexture] = useState<THREE.Texture | null>(null)

  // Load terrain and satellite for the area
  useEffect(() => {
    if (!mapboxToken) return

    const zoom = terrainZoom
    const { x: centerTileX, y: centerTileY } = latLonToTile(centerLat, centerLon, zoom)
    
    // Calculate tile grid bounds
    const halfSize = Math.floor(terrainSize / 2)
    const startTileX = centerTileX - halfSize
    const startTileY = centerTileY - halfSize
    const endTileX = startTileX + terrainSize - 1
    const endTileY = startTileY + terrainSize - 1

    console.log(`Loading terrain grid z${zoom} from ${startTileX}/${startTileY} to ${endTileX}/${endTileY}`)

    // Load and stitch terrain tiles
    const loadGrid = async () => {
      const tilePromises = []
      for (let ty = startTileY; ty <= endTileY; ty++) {
        for (let tx = startTileX; tx <= endTileX; tx++) {
          tilePromises.push(loadTerrainTile(tx, ty, zoom, mapboxToken))
        }
      }
      
      const tiles = await Promise.all(tilePromises)
      if (tiles.some(t => !t)) return null
      
      const singleTileSize = Math.sqrt(tiles[0]!.length)
      const fullSize = singleTileSize * terrainSize
      const elevations = new Float32Array(fullSize * fullSize)
      
      // Stitch tiles into full buffer
      for (let ty = 0; ty < terrainSize; ty++) {
        for (let tx = 0; tx < terrainSize; tx++) {
          const tile = tiles[ty * terrainSize + tx]!
          for (let y = 0; y < singleTileSize; y++) {
            for (let x = 0; x < singleTileSize; x++) {
              const destX = tx * singleTileSize + x
              const destY = ty * singleTileSize + y
              elevations[destY * fullSize + destX] = tile[y * singleTileSize + x]
            }
          }
        }
      }
      return elevations
    }

    loadGrid().then(elevations => {
      if (!elevations) {
        console.error('Failed to load terrain grid')
        return
      }

      const totalSize = Math.sqrt(elevations.length)
      const segments = Math.min(totalSize - 1, 256) // Limit for performance
      
      // Find min/max elevation
      let minElev = Infinity
      for (let i = 0; i < elevations.length; i++) {
        if (elevations[i] < minElev) minElev = elevations[i]
      }

      // Create geometry
      const geo = new THREE.PlaneGeometry(1, 1, segments, segments)
      const positions = geo.attributes.position.array as Float32Array
      const uvs = geo.attributes.uv.array as Float32Array

      const n = Math.pow(2, zoom)
      for (let i = 0; i < positions.length / 3; i++) {
        const u = uvs[i * 2]
        const v = uvs[i * 2 + 1]

        // Fractional slippy tile coords across the whole grid
        const xFloat = startTileX + u * terrainSize
        const yFloat = startTileY + (1 - v) * terrainSize

        const lon = (xFloat / n) * 360 - 180
        const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * yFloat) / n)))
        const lat = (latRad * 180) / Math.PI

        // Sample elevation (bilinear) from combined heightmap
        const px = u * (totalSize - 1)
        const py = (1 - v) * (totalSize - 1)
        const x0 = Math.floor(px)
        const y0 = Math.floor(py)
        const x1 = Math.min(x0 + 1, totalSize - 1)
        const y1 = Math.min(y0 + 1, totalSize - 1)
        const fx = px - x0
        const fy = py - y0

        const e00 = elevations[y0 * totalSize + x0]
        const e10 = elevations[y0 * totalSize + x1]
        const e01 = elevations[y1 * totalSize + x0]
        const e11 = elevations[y1 * totalSize + x1]
        
        const rawElev = (
          e00 * (1 - fx) * (1 - fy) +
          e10 * fx * (1 - fy) +
          e01 * (1 - fx) * fy +
          e11 * fx * fy
        )

        // Ground the block on ellipsoid and apply offset + exaggeration
        const elevation = (rawElev - minElev) * terrainExaggeration + terrainAltitudeOffset

        // Convert to ECEF
        const pos = new Geodetic(radians(lon), radians(lat), elevation).toECEF()
        positions[i * 3] = pos.x
        positions[i * 3 + 1] = pos.y
        positions[i * 3 + 2] = pos.z
      }
      
      geo.attributes.position.needsUpdate = true
      geo.computeVertexNormals()
      
      // Flip normals to point outward
      const normals = geo.attributes.normal.array as Float32Array
      const posArr = geo.attributes.position.array as Float32Array
      for (let i = 0; i < normals.length / 3; i++) {
        const px = posArr[i * 3]
        const py = posArr[i * 3 + 1]
        const pz = posArr[i * 3 + 2]
        const dot = normals[i * 3] * px + normals[i * 3 + 1] * py + normals[i * 3 + 2] * pz
        if (dot < 0) {
          normals[i * 3] *= -1
          normals[i * 3 + 1] *= -1
          normals[i * 3 + 2] *= -1
        }
      }
      geo.attributes.normal.needsUpdate = true
      geo.computeBoundingSphere()
      setGeometry(geo)
    })

    // Texture stitching across the grid
    const tZoom = Math.max(terrainZoom, Math.min(textureZoom || terrainZoom, terrainZoom + 4))
    const zoomDiff = tZoom - zoom
    const scale = 2 ** zoomDiff

    const startX = startTileX * scale
    const startY = startTileY * scale
    const endX = (endTileX + 1) * scale - 1
    const endY = (endTileY + 1) * scale - 1

    const tilesX = endX - startX + 1
    const tilesY = endY - startY + 1
    
    console.log(`Stitching texture grid: z${tZoom} grid ${tilesX}x${tilesY}`)
    
    const tileSize = 512
    const canvas = document.createElement('canvas')
    canvas.width = tilesX * tileSize
    canvas.height = tilesY * tileSize
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let loadedCount = 0
    const totalTiles = tilesX * tilesY
    let isAborted = false

    for (let y = 0; y < tilesY; y++) {
      for (let x = 0; x < tilesX; x++) {
        const globalX = startX + x
        const globalY = startY + y
        const url = mapboxStyleTileUrl(basemapStyle, mapboxToken)
          .replace('{z}', String(tZoom))
          .replace('{x}', String(globalX))
          .replace('{y}', String(globalY))
        
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload = () => {
          if (isAborted) return
          ctx.drawImage(img, x * tileSize, y * tileSize, tileSize, tileSize)
          loadedCount++
          if (loadedCount === totalTiles) {
            const tex = new THREE.CanvasTexture(canvas)
            tex.colorSpace = THREE.SRGBColorSpace
            tex.minFilter = THREE.LinearFilter
            tex.magFilter = THREE.LinearFilter
            setSatelliteTexture(tex)
          }
        }
        img.src = url
      }
    }

    return () => {
      isAborted = true
      if (geometry) geometry.dispose()
      if (satelliteTexture) satelliteTexture.dispose()
    }
  }, [mapboxToken, basemapStyle, centerLat, centerLon, terrainExaggeration, terrainAltitudeOffset, terrainSize, terrainZoom, textureZoom])

  if (!geometry || !satelliteTexture) return null

  // Terrain mesh with satellite texture
  return (
    <mesh ref={meshRef} geometry={geometry} frustumCulled={false}>
      <meshBasicMaterial 
        map={satelliteTexture}
        side={THREE.DoubleSide}
        polygonOffset={true}
        polygonOffsetFactor={-1} // Pull mesh forward slightly to prevent z-fighting without physical offset
        polygonOffsetUnits={-1}
      />
    </mesh>
  )
}

// Globe with XYZ tiles
const MapboxGlobeWithTerrain: FC<{ 
  mapboxToken: string
  basemapStyle: string
  errorTarget: number
  globeEnabled?: boolean
}> = ({ mapboxToken, basemapStyle, errorTarget, globeEnabled = true }) => {
  const url = mapboxStyleTileUrl(basemapStyle, mapboxToken)
  const controls = useThree(({ controls }) => controls as GlobeControlsImpl | null)

  useEffect(() => {
    if (controls != null) {
      const callback = (): void => {
        controls.adjustHeight = true
        controls.removeEventListener('start', callback)
      }
      controls.addEventListener('start', callback)
      return () => {
        controls.removeEventListener('start', callback)
      }
    }
  }, [controls])

  return (
    <>
      {/* Base globe with satellite imagery */}
      <TilesRenderer
        key={`${mapboxToken}-${basemapStyle}-${errorTarget}`}
        errorTarget={errorTarget}
      >
        {globeEnabled && (
          <TilesPlugin
            plugin={XYZTilesPlugin}
            args={{
              url,
              shape: 'ellipsoid',
              tileDimension: 512
            }}
          />
        )}
        <GlobeControls
          enableDamping
          adjustHeight={false}
          maxAltitude={Math.PI * 0.55}
        />
      </TilesRenderer>
    </>
  )
}

interface SceneProps {
  longitude?: number
  latitude?: number
  heading?: number
  pitch?: number
  distance?: number
  coverage?: number
  dayOfYear?: number
  timeOfDay?: number
  exposure?: number
}

const Scene: FC<SceneProps> = ({
  longitude = -118.601,  // User requested location
  latitude = 34.038,
  heading = 0,
  pitch = -40,    // Looking down at terrain
  distance = 25000,  // 25km out
  coverage = 0.35,
  dayOfYear = 0,
  timeOfDay = 9.4,
  exposure = 15
}) => {
  const { toneMappingMode } = useToneMappingControls({ exposure })
  const { lensFlare, normal, depth } = useControls(
    'effects',
    { lensFlare: true, depth: false, normal: false },
    { collapsed: true }
  )
  const motionDate = useLocalDateControls({ longitude, dayOfYear, timeOfDay })
  const { correctAltitude, correctGeometricError } = useControls(
    'atmosphere',
    { correctAltitude: true, correctGeometricError: true },
    { collapsed: true }
  )

  const { mapboxToken, basemapStyle, errorTarget, globeEnabled } = useControls('mapbox', {
    mapboxToken: {
      value: 'pk.eyJ1IjoiZXZhbmRhcHBsZWdhdGUiLCJhIjoiY2tmbzA1cWM1MWozeTM4cXV4eHUwMzFhdiJ9.Z5f9p8jJD_N1MQwycF2NEw',
      label: 'Access Token'
    },
    globeEnabled: { value: true, label: 'Enable Globe Map' },
    basemapStyle: {
      value: 'mapbox/satellite-v9',
      options: {
        'Satellite': 'mapbox/satellite-v9',
        'Satellite Streets': 'mapbox/satellite-streets-v12',
        'Streets': 'mapbox/streets-v12',
        'Outdoors': 'mapbox/outdoors-v12',
        'Light': 'mapbox/light-v11',
        'Dark': 'mapbox/dark-v11',
        'Burgundy': 'mapbox://styles/evandapplegate/clrwzxv8b016s01pbgmsa8fcs',
        'Minimo': 'mapbox://styles/evandapplegate/ckgzk8twb0xol19qm5131gzy3',
        'Beige': 'mapbox://styles/evandapplegate/cm0o5j76w024v01o0ds82fzpr',
        'Warm': 'mapbox://styles/evandapplegate/cmie1azfq008f01r97qppgp2t',
        'Green-y': 'mapbox://styles/evandapplegate/cmc58lfs6006z01sr1qse2mbu',
        'Frank': 'mapbox://styles/evandapplegate/cmie1lfrg000d01stbv41djit',
        'American Memory': 'mapbox://styles/evandapplegate/cmie1ntqn007n01svgxmxh4g8',
        'Basic Overcast': 'mapbox://styles/evandapplegate/cmie1s1ql007501snhbf3478v'
      },
      label: 'Basemap Style'
    },
    errorTarget: {
      value: 2,
      min: 0.1,
      max: 20,
      step: 0.1,
      label: 'Detail (lower=sharper)'
    }
  })

  const { 
    terrainEnabled, 
    terrainExaggeration, 
    terrainZoom, 
    textureZoom, 
    terrainLat, 
    terrainLon, 
    terrainAltitudeOffset,
    terrainSize
  } = useControls('terrain', {
    terrainEnabled: { value: true, label: 'Enable 3D Terrain' },
    terrainExaggeration: { value: 1.5, min: 0.1, max: 50, step: 0.1, label: 'Exaggeration' },
    terrainAltitudeOffset: { value: 0, min: -5000, max: 5000, step: 10, label: 'Altitude Offset' },
    terrainSize: { value: 1, min: 1, max: 5, step: 1, label: 'Chunk Size (tiles)' },
    terrainZoom: { value: 12, min: 8, max: 16, step: 1, label: 'Terrain Detail (zoom)' },
    textureZoom: { value: 16, min: 12, max: 18, step: 1, label: 'Texture Detail (zoom)' },
    terrainLat: { value: 34.038, min: -90, max: 90, step: 0.001, label: 'Latitude' },
    terrainLon: { value: -118.601, min: -180, max: 180, step: 0.001, label: 'Longitude' }
  })

  const camera = useThree(({ camera }) => camera)

  useLayoutEffect(() => {
    new PointOfView(distance, radians(heading), radians(pitch)).decompose(
      new Geodetic(radians(longitude), radians(latitude)).toECEF(),
      camera.position,
      camera.quaternion,
      camera.up
    )
  }, [longitude, latitude, heading, pitch, distance, camera])

  const composerRef = useRef<EffectComposerImpl>(null)
  useFrame(() => {
    const composer = composerRef.current
    if (composer != null) {
      composer.passes.forEach(pass => {
        if (pass.fullscreenMaterial instanceof EffectMaterial) {
          pass.fullscreenMaterial.adoptCameraSettings(camera)
        }
      })
    }
  })

  const atmosphereRef = useRef<AtmosphereApi>(null)
  useFrame(() => {
    atmosphereRef.current?.updateByDate(new Date(motionDate.get()))
  })

  const [clouds, setClouds] = useState<CloudsEffect | null>(null)
  const [{ enabled: cloudsEnabled, toneMapping }, cloudsProps] = useCloudsControls(clouds, {
    coverage: 0,  // Disabled to see terrain
    animate: false
  })

  return (
    <>
      {/* Render terrain outside Atmosphere for proper blending */}
      {mapboxToken && terrainEnabled && (
        <MapboxTerrainMesh
          mapboxToken={mapboxToken}
          basemapStyle={basemapStyle}
          centerLat={terrainLat}
          centerLon={terrainLon}
          terrainExaggeration={terrainExaggeration}
          terrainAltitudeOffset={terrainAltitudeOffset}
          terrainSize={terrainSize}
          terrainZoom={terrainZoom}
          textureZoom={textureZoom}
        />
      )}
      
      <Atmosphere ref={atmosphereRef} correctAltitude={correctAltitude}>
        <Sky />
        <Stars data='atmosphere/stars.bin' />
        <SunLight />
        <SkyLight />

        {mapboxToken && (
          <MapboxGlobeWithTerrain 
            mapboxToken={mapboxToken} 
            basemapStyle={basemapStyle}
            errorTarget={errorTarget}
            globeEnabled={globeEnabled}
          />
        )}

      <EffectComposer ref={composerRef} multisampling={0}>
        <Fragment
          key={JSON.stringify([
            correctGeometricError,
            lensFlare,
            normal,
            depth,
            cloudsEnabled,
            toneMappingMode
          ])}
        >
          {!normal && !depth && (
            <>
              {cloudsEnabled && (
                <Clouds
                  ref={setClouds}
                  shadow-farScale={0.25}
                  {...cloudsProps}
                />
              )}
              <AerialPerspective
                sky
                sunLight
                skyLight
                correctGeometricError={correctGeometricError}
                albedoScale={2 / Math.PI}
              />
            </>
          )}
          {toneMapping && (
            <>
              {lensFlare && <LensFlare />}
              {depth && <Depth useTurbo />}
              {normal && <Normal />}
              {!normal && !depth && (
                <>
                  <ToneMapping mode={toneMappingMode} />
                  <SMAA />
                  <Dithering />
                </>
              )}
            </>
          )}
        </Fragment>
      </EffectComposer>
    </Atmosphere>
    </>
  )
}

const Story: StoryFn = () => (
  <Canvas 
    gl={{ depth: false, logarithmicDepthBuffer: true }}
    camera={{ near: 100, far: 1e8 }}
  >
    <Stats />
    <Scene />
  </Canvas>
)

export default Story
