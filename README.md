# Mapbox in Three-Geospatial

Integration of Mapbox terrain-rgb tiles and style tiles with `@takram/three-geospatial` for rendering 3D terrain meshes on a geospatial globe.


## Usage

### In Storybook

1. Run Storybook:
   ```sh
   pnpm nx run storybook:storybook --port 6006
   ```

2. Navigate to: `http://localhost:6006/?path=/story/atmosphere-atmosphere--mapbox`

3. Configure in Controls panel:
   - **mapbox**: Access token, style selection, globe toggle
   - **terrain**: Enable 3D, exaggeration, altitude offset, chunk size, zoom levels, lat/lon

4. Default lat-longs are stored in `storybook/src/atmosphere/Atmosphere-Mapbox.tsx` , add your own mapbox API key, clouds not visible by default because the slider starts at 0, crank that up to see clouds.

## Overview

This implementation demonstrates how to:
- Load Mapbox terrain-rgb elevation data
- Convert 2D terrain tiles into 3D meshes using Three.js
- Stitch multiple tiles for seamless terrain coverage
- Apply satellite imagery textures aligned to terrain geometry
- Integrate with `@takram/three-atmosphere` for realistic atmospheric rendering

## Features

- **3D Terrain Mesh**: Converts Mapbox terrain-rgb PNG tiles into Three.js geometry
- **Multiple Style Support**: Supports all Mapbox styles (Satellite, Streets, Outdoors, Light, Dark, and custom styles)
- **Terrain Controls**:
  - Exaggeration (0.1x - 50x)
  - Altitude offset (-5000m to 5000m)
  - Chunk size (1-5 tiles for larger coverage)
  - Terrain detail zoom (8-16)
  - Texture detail zoom (12-18)
- **Performance Toggle**: Option to disable underlying globe map for faster loading
- **WGS84 Compliant**: Uses `Geodetic` class from `@takram/three-geospatial` for accurate ECEF conversion

## How It Works

### Terrain-RGB Decoding

Mapbox encodes elevation data in PNG tiles where RGB values represent height:
```
height = -10000 + ((R * 256² + G * 256 + B) * 0.1) meters
```

The implementation:
1. Fetches terrain-rgb tiles from Mapbox API
2. Extracts RGB values from each pixel
3. Decodes to elevation values (Float32Array)
4. Stitches multiple tiles for grid coverage

### 3D Mesh Generation

1. **Create Base Geometry**: Start with `THREE.PlaneGeometry` (flat plane)
2. **Calculate Positions**: For each vertex:
   - Convert tile coordinates → lat/lon (Web Mercator projection)
   - Sample elevation using bilinear interpolation
   - Apply exaggeration and altitude offset
   - Convert to ECEF coordinates using WGS84 ellipsoid
   - Set vertex position in 3D space
3. **Compute Normals**: Calculate vertex normals pointing outward from Earth's center
4. **Apply Texture**: Stitch satellite/style tiles and UV-map to geometry

### Coordinate Conversion

Uses `Geodetic` class from `@takram/three-geospatial`:
```typescript
const pos = new Geodetic(radians(lon), radians(lat), elevation).toECEF()
```

This ensures accurate positioning on the WGS84 ellipsoid, matching the underlying globe.

### Code Structure

Main implementation: `storybook/src/atmosphere/Atmosphere-Mapbox.tsx`

Key components:
- `MapboxTerrainMesh`: Renders 3D terrain mesh from elevation data
- `MapboxGlobeWithTerrain`: Renders underlying globe with XYZ tiles
- `decodeTerrainRGB()`: Decodes RGB values to elevation
- `loadTerrainTile()`: Fetches and processes terrain-rgb tiles
- `latLonToTile()`: Converts geographic coordinates to tile indices

## Mapbox Styles Supported

- Satellite (`mapbox/satellite-v9`)
- Satellite Streets (`mapbox/satellite-streets-v12`)
- Streets (`mapbox/streets-v12`)
- Outdoors (`mapbox/outdoors-v12`)
- Light (`mapbox/light-v11`)
- Dark (`mapbox/dark-v11`)
- Custom styles from [Evan Applegate's Style Gallery](https://evanapplegate.github.io/Mapbox_style_gallery/):
  - Burgundy, Minimo, Beige, Warm, Green-y, Frank, American Memory, Basic Overcast

## Performance Considerations

**Current Implementation** (CPU-based):
- Geometry recreation on every slider change
- Vertex position calculation in JavaScript
- Can cause browser slowdown with large terrain chunks

**Optimization Opportunities**:
- Move vertex displacement to GPU shader
- Cache elevation data separately from geometry updates
- Debounce slider inputs
- Use Web Workers for elevation decoding

## Dependencies

- `three` - 3D rendering
- `@react-three/fiber` - React renderer for Three.js
- `@takram/three-geospatial` - Geodetic utilities
- `@takram/three-atmosphere` - Atmospheric rendering
- `3d-tiles-renderer` - Tile loading infrastructure

## Mapbox API Requirements

Requires a Mapbox access token with:
- `mapbox.terrain-rgb` tiles access
- Styles API access for basemap tiles

Get your token at: https://account.mapbox.com/access-tokens/

## License

MIT
