import struct, zlib, subprocess, os, json, base64, math, collections

ROOT = '/home/user/El-torete'
TREES = os.path.join(ROOT, 'src/assets/decorativos/trees')
OUT = os.path.join(TREES, 'tree.glb')
TMP = '/tmp/treebuild'
os.makedirs(TMP, exist_ok=True)

# ---------------------------------------------------------------- FBX parsing
data = open(os.path.join(TREES, 'SM_HP_Tree.FBX'), 'rb').read()

def parse_props(off, plen):
    props = []; p = off; stop = off + plen
    while p < stop:
        t = chr(data[p]); p += 1
        if t in 'YCIFDL':
            f = {'Y': '<h', 'C': '<B', 'I': '<i', 'F': '<f', 'D': '<d', 'L': '<q'}[t]
            n = struct.calcsize(f)
            props.append(struct.unpack(f, data[p:p+n])[0]); p += n
        elif t in 'SR':
            ln = struct.unpack('<I', data[p:p+4])[0]; p += 4
            raw = data[p:p+ln]; p += ln
            props.append(raw if t == 'R' else raw.decode('utf8', 'replace'))
        elif t in 'fdlib':
            ln, enc, clen = struct.unpack('<III', data[p:p+12]); p += 12
            if enc:
                raw = zlib.decompress(data[p:p+clen]); p += clen
            else:
                raw = data[p:p+ln]; p += ln
            props.append((t, raw))
        else:
            raise ValueError('bad prop type %r' % t)
    return props

def read_node(off):
    nend, num, plen = struct.unpack('<III', data[off:off+12])
    nl = data[off+12]
    name = data[off+13:off+13+nl].decode('utf8', 'replace')
    pstart = off + 13 + nl
    props = parse_props(pstart, plen)
    children = []
    p = pstart + plen
    # La malla de colisión UCX del export de Unreal está truncada: se ignora entera.
    if not (name == 'Geometry' and isinstance(props[1], str) and props[1].startswith('UCX_')):
        while p < nend:
            if data[p:p+13] == b'\x00' * 13:
                break
            c, p = read_node(p)
            children.append(c)
    return {'name': name, 'props': props, 'children': children}, nend

pos = 27
top = {}
while pos < len(data):
    n, pos = read_node(pos)
    if not n['name']:
        break
    top[n['name']] = n

def child(node, name):
    for c in node['children']:
        if c['name'] == name:
            return c
    return None

def arr(node, name):
    return child(node, name)['props'][0]

def floats(tagged):
    t, raw = tagged
    fmt = 'd' if t == 'd' else 'f'
    n = struct.calcsize(fmt)
    return list(struct.unpack('<%d%s' % (len(raw)//n, fmt), raw[:len(raw)//n*n]))

def ints(tagged):
    t, raw = tagged
    fmt = 'q' if t == 'l' else 'i'
    n = struct.calcsize(fmt)
    return list(struct.unpack('<%d%s' % (len(raw)//n, fmt), raw[:len(raw)//n*n]))

objects = top['Objects']['children']
geo = [g for g in objects if g['name'] == 'Geometry' and g['props'][1].startswith('SM_HP')][0]
verts = floats(arr(geo, 'Vertices'))
poly = ints(arr(geo, 'PolygonVertexIndex'))
uvn = child(geo, 'LayerElementUV')
uvs = floats(arr(uvn, 'UV'))
uvidx = ints(arr(uvn, 'UVIndex'))
norm_node = child(geo, 'LayerElementNormal')
norm_index_node = child(norm_node, 'NormalsIndex') or child(norm_node, 'NormalIndex')
normals = floats(arr(norm_node, 'Normals'))
norm_idx = ints(arr(norm_node, 'NormalsIndex')) if norm_index_node else None
matidx = ints(arr(child(geo, 'LayerElementMaterial'), 'Materials'))
print('normals', len(normals)//3, 'norm idx', None if norm_idx is None else len(norm_idx))

# Z-up (Unreal) → Y-up (glTF); escala cm → m
def to_gltf(v):
    x, y, z = v
    return (x * 0.01, z * 0.01, -y * 0.01)

# ---- construir triángulos con UV/normal por esquina -------------------------
tris = []  # (mat, [ (v, uv, n) x3 ])
cur_v = []; cur_uv = []; cur_n = []
corner = 0
poly_index = 0
for i, idx in enumerate(poly):
    vi = ~idx if idx < 0 else idx
    cur_v.append(vi)
    cur_uv.append(uvidx[i])
    cur_n.append(norm_idx[i] if norm_idx is not None else i)
    if idx < 0:
        mat = matidx[poly_index]
        for k in range(1, len(cur_v) - 1):
            tris.append((mat, [cur_v[0], cur_v[k], cur_v[k+1]],
                         [cur_uv[0], cur_uv[k], cur_uv[k+1]],
                         [cur_n[0], cur_n[k], cur_n[k+1]]))
        cur_v = []; cur_uv = []; cur_n = []
        poly_index += 1
print('triangles', len(tris))

# pico de altura para normalizar
max_y = max(verts[i*3+2] for i in range(len(verts)//3))

def build_mesh(triangle_list, name):
    """Convierte triángulos por material en primitivas glTF: un vértice por esquina única
    (posición + UV + normal) e índices globales compartiendo un solo accessor POSITION."""
    groups = collections.defaultdict(list)
    for mat, v, uv, n in triangle_list:
        groups[mat].append((v, uv, n))
    out = {'positions': [], 'normals': [], 'uvs': [], 'indices': [], 'primitives': []}
    vcount = 0
    # Deduplicación global por posición + UV: las normales de estas tarjetas de hoja varían por
    # esquina pero apenas aportan, así que se conserva la primera. Ahorra ~70 % de vértices.
    lookup = {}
    for mat in sorted(groups):
        indices = []
        for corners_v, corners_uv, corners_n in groups[mat]:
            for k in range(3):
                vi = corners_v[k]
                uvi = corners_uv[k]
                ni = corners_n[k]
                key = (vi, uvi)
                index = lookup.get(key)
                if index is None:
                    index = vcount
                    lookup[key] = index
                    vcount += 1
                    px, py, pz = to_gltf((verts[vi*3], verts[vi*3+1], verts[vi*3+2]))
                    out['positions'].extend((px, py, pz))
                    nx, ny, nz = to_gltf((normals[ni*3], normals[ni*3+1], normals[ni*3+2]))
                    length = math.sqrt(nx*nx + ny*ny + nz*nz) or 1.0
                    out['normals'].extend((nx/length, ny/length, nz/length))
                    out['uvs'].extend((uvs[uvi*2], uvs[uvi*2+1]))
                indices.append(index)
        start = len(out['indices'])
        out['indices'].extend(indices)
        out['primitives'].append({'material': mat, 'start': start, 'count': len(indices)})
    return out


def reduce_geometry(triangle_list, leaf_ratio):
    """LOD por muestreo del follaje. La corteza se mantiene intacta (ramas finas) y de las
    tarjetas de hoja se conserva un subconjunto regular ordenado por profundidad radial: las
    del borde de la copa primero, para que la silueta no cambie al alejarse."""
    trunk = [t for t in triangle_list if t[0] == 0]
    leaves = [t for t in triangle_list if t[0] != 0]
    if leaf_ratio >= 1.0:
        return list(triangle_list)

    def centroid(t):
        acc = [0.0, 0.0, 0.0]
        for vi in t[1]:
            acc[0] += verts[vi * 3]
            acc[1] += verts[vi * 3 + 1]
            acc[2] += verts[vi * 3 + 2]
        return [c / 3.0 for c in acc]

    centers = [centroid(t) for t in leaves]
    cx = sum(c[0] for c in centers) / len(centers)
    cy = sum(c[2] for c in centers) / len(centers)

    def radius2(i):
        return (centers[i][0] - cx) ** 2 + (centers[i][1] - cy) ** 2

    # 0 % = centro de la copa, 100 % = borde.
    ranked = sorted(range(len(leaves)), key=radius2)
    keep_count = max(800, int(len(leaves) * leaf_ratio))
    kept = set()
    n = len(ranked)
    # Muestreo uniforme de todo el rango + refuerzo del 35 % exterior (la silueta).
    for k in range(keep_count):
        kept.add(ranked[min(n - 1, int(k * n / keep_count))])
    for k in range(int(keep_count * 0.35)):
        kept.add(ranked[n - 1 - int(k * n * 0.35 / max(1, int(keep_count * 0.35)))])
    return trunk + [leaves[i] for i in sorted(kept)]


full = build_mesh(tris, 'full')
levels = [('tree_lod0', full)]
for ratio in (0.62, 0.3):
    reduced = build_mesh(reduce_geometry(tris, ratio), 'lod%g' % ratio)
    levels.append(('tree_lod%d' % len(levels), reduced))
    print('lod', ratio, 'verts', len(reduced['positions'])//3, 'tris', len(reduced['indices'])//3)
    import pickle
    pickle.dump((reduced, verts, normals, uvs), open('/tmp/treebuild/lod_%g.pkl' % ratio, 'wb'))
print('full verts', len(full['positions'])//3, 'tris', len(full['indices'])//3)

# --------------------------------------------------------------- texturas
def texture(src, dst_size, dst, quality=None, flatten=None):
    cmd = ['convert', os.path.join(TREES, src), '-resize', '%dx%d!' % (dst_size, dst_size)]
    if flatten:
        cmd += ['-background', flatten, '-alpha', 'remove', '-alpha', 'off']
    cmd += [dst]
    if quality is not None:
        cmd = cmd[:1] + ['-quality', str(quality)] + cmd[1:]
    subprocess.run(cmd, check=True)
    return dst

leaf_tex = texture('T_HP_Tree_Leaf.PNG', 512, os.path.join(TMP, 'leaf.png'))
trunk_tex = texture('T_HP_Tree_Trunk.PNG', 512, os.path.join(TMP, 'trunk.jpg'), quality=88)
normal_tex = texture('T_HP_Tree_Trunk_normal.PNG', 512, os.path.join(TMP, 'trunk_normal.jpg'), quality=88)
for p in (leaf_tex, trunk_tex, normal_tex):
    print(os.path.basename(p), os.path.getsize(p) // 1024, 'KB')

# ------------------------------------------------------------ ensamblar glTF
binary = bytearray()
buffer_views = []
accessors = []

def add_view(payload, target=None, stride=None):
    while len(binary) % 4:
        binary.append(0)
    offset = len(binary)
    binary.extend(payload)
    view = {'buffer': 0, 'byteOffset': offset, 'byteLength': len(payload)}
    if target:
        view['target'] = target
    if stride:
        view['byteStride'] = stride
    buffer_views.append(view)
    return len(buffer_views) - 1

def add_accessor(view, component_type, count, type_, minmax=None, normalized=False):
    accessor = {'bufferView': view, 'componentType': component_type, 'count': count, 'type': type_}
    if normalized:
        accessor['normalized'] = True
    if minmax:
        accessor['min'], accessor['max'] = minmax
    accessors.append(accessor)
    return len(accessors) - 1

meshes = []
nodes = []
scenes_nodes = []
for label, mesh in levels:
    pos_bytes = struct.pack('<%df' % len(mesh['positions']), *mesh['positions'])
    xs = mesh['positions'][0::3]; ys = mesh['positions'][1::3]; zs = mesh['positions'][2::3]
    nrm_quantized = [max(0, min(255, round((n + 1.0) * 127.5))) for n in mesh['normals']]
    nrm_bytes = struct.pack('<%dB' % len(nrm_quantized), *nrm_quantized)
    uv_bytes = struct.pack('<%df' % len(mesh['uvs']), *mesh['uvs'])
    # El accessor declara 5123 (uint16) o 5125 (uint32) según el número de vértices, así que
    # los índices DEBEN empaquetarse con el mismo ancho. Si no, el GPU lee los uint32 como
    # uint16 y salen triángulos basura (hojas estiradas en radios, media malla degenerada).
    idx_component = 5123 if len(mesh['positions']) // 3 <= 65535 else 5125
    idx_fmt = '<%dH' if idx_component == 5123 else '<%dI'
    idx_bytes = struct.pack(idx_fmt % len(mesh['indices']), *mesh['indices'])
    pos_view = add_view(pos_bytes, 34962)
    nrm_view = add_view(nrm_bytes, 34962)
    uv_view = add_view(uv_bytes, 34962)
    idx_view = add_view(idx_bytes, 34963)
    pos_acc = add_accessor(pos_view, 5126, len(mesh['positions'])//3, 'VEC3',
                           [[min(xs), min(ys), min(zs)], [max(xs), max(ys), max(zs)]])
    nrm_acc = add_accessor(nrm_view, 5121, len(mesh['normals'])//3, 'VEC3', normalized=True)
    uv_acc = add_accessor(uv_view, 5126, len(mesh['uvs'])//2, 'VEC2')
    prims = []
    for p in mesh['primitives']:
        # Mismo ancho que declara el accessor de esta primitiva (ver comentario de arriba).
        part = struct.pack(idx_fmt % p['count'], *mesh['indices'][p['start']:p['start'] + p['count']])
        part_view = add_view(part, 34963)
        prims.append({
            'attributes': {'POSITION': pos_acc, 'NORMAL': nrm_acc, 'TEXCOORD_0': uv_acc},
            'indices': add_accessor(part_view, idx_component, p['count'], 'SCALAR'),
            'material': p['material'],
        })
    meshes.append({'name': label, 'primitives': prims})
    nodes.append({'name': label, 'mesh': len(meshes) - 1})
    scenes_nodes.append(len(nodes) - 1)

# imágenes embebidas (bufferViews propias)
images = []
textures = []
for path, mime in ((leaf_tex, 'image/png'), (trunk_tex, 'image/jpeg'), (normal_tex, 'image/jpeg')):
    payload = open(path, 'rb').read()
    view = add_view(payload)
    images.append({'bufferView': view, 'mimeType': mime})
    textures.append({'source': len(images) - 1, 'sampler': 0})

materials = [
    {
        'name': 'M_HP_Tree_Trunk',
        'pbrMetallicRoughness': {
            'baseColorTexture': {'index': 1},
            'metallicFactor': 0.0,
            'roughnessFactor': 0.88,
        },
        'normalTexture': {'index': 2, 'scale': 1.0},
        'doubleSided': True,
    },
    {
        'name': 'M_HP_Tree_Leaf',
        'pbrMetallicRoughness': {
            'baseColorTexture': {'index': 0},
            'metallicFactor': 0.0,
            'roughnessFactor': 0.72,
        },
        'alphaMode': 'MASK',
        'alphaCutoff': 0.4,
        'doubleSided': True,
    },
]

buffer_payload = bytes(binary)
gltf = {
    'asset': {'version': '2.0', 'generator': 'El-torete tree pipeline'},
    'scene': 0,
    'scenes': [{'nodes': scenes_nodes}],
    'nodes': nodes,
    'meshes': meshes,
    'materials': materials,
    'textures': textures,
    'images': images,
    'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
    'accessors': accessors,
    'bufferViews': buffer_views,
    'buffers': [{'byteLength': len(buffer_payload)}],
}
json_bytes = json.dumps(gltf, separators=(',', ':')).encode('utf8')
while len(json_bytes) % 4:
    json_bytes += b' '
bin_payload = buffer_payload
while len(bin_payload) % 4:
    bin_payload += b'\x00'

total = 12 + 8 + len(json_bytes) + 8 + len(bin_payload)
glb = bytearray()
glb += struct.pack('<III', 0x46546C67, 2, total)
glb += struct.pack('<II', len(json_bytes), 0x4E4F534A) + json_bytes
glb += struct.pack('<II', len(bin_payload), 0x004E4942) + bin_payload
open(OUT, 'wb').write(glb)
print('GLB', OUT, round(len(glb) / 1024), 'KB')
