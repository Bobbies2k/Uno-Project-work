/**
     * ============================================================================
     * 3D BIOMECHANICAL IDLE CHILDREN OVERLAY ENGINE (THREE.JS WEBGL)
     * ============================================================================
     * Key Engineering Highlights:
     * 1. Transparent WebGLRenderer (`alpha: true`) with `ShadowMaterial` ground plane
     *    so realistic soft shadows fall directly onto the host webpage below.
     * 2. Hierarchical 3D Character Skeleton (`ChildRig3D`):
     *    Root -> Pelvis -> Lumbar -> Thoracic Spine -> Neck -> Head (with Hair/Ponytail)
     *         -> Left/Right Clavicle -> Shoulder -> Elbow -> Wrist/Hand
     *         -> Left/Right Hip -> Knee -> Ankle -> Heel/Midfoot -> Toe Box
     * 3. Biomechanical Gait & Procedural Pose Blending:
     *    - Counter-rotating pelvis yaw and thoracic shoulder twist
     *    - Lateral pelvic tilt (hip drop) during single-leg stance
     *    - Asymmetric running leg cycle: high knee drive in swing, stiff-spring shock
     *      absorption on heel strike, and plantarflexed toe-off propulsion
     *    - Spring-damper physics on ponytails, hoodies, and backpacks
     * 4. 3D Volumetric Dust Particle System (`THREE.InstancedMesh` / pooled spheres)
     */

    (() => {
      'use strict';

      // --------------------------------------------------------------------------
      // DOM ELEMENTS
      // --------------------------------------------------------------------------
      const container = document.getElementById('webglOverlay');
      const sceneCaptionEl = document.getElementById('sceneCaption');
      const reducedMotionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');

      if (!container) {
        console.error('UNO idle animation requires a #webglOverlay element.');
        return;
      }

      if (!window.THREE) {
        console.error('UNO idle animation could not load Three.js.');
        return;
      }

      let idleTimer;
      let animationFrameId = null;
      let prevTime = 0;

      // --------------------------------------------------------------------------
      // MATH & SPRING UTILITIES
      // --------------------------------------------------------------------------
      const MathUtils3D = {
        clamp: (v, min, max) => Math.max(min, Math.min(max, v)),
        lerp: (a, b, t) => a + (b - a) * t,
        damp: (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt)),
        dampAngle: (a, b, lambda, dt) => {
          let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          return a + diff * (1 - Math.exp(-lambda * dt));
        },
        easeOutCubic: (t) => 1 - Math.pow(1 - t, 3),
        easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
        smoothstep: (e0, e1, x) => {
          const t = MathUtils3D.clamp((x - e0) / (e1 - e0), 0, 1);
          return t * t * (3 - 2 * t);
        }
      };

      class Spring1D {
        constructor(initial = 0, stiffness = 150, damping = 12) {
          this.value = initial;
          this.velocity = 0;
          this.stiffness = stiffness;
          this.damping = damping;
        }
        step(target, dt) {
          const accel = (target - this.value) * this.stiffness;
          this.velocity = (this.velocity + accel * dt) * Math.exp(-this.damping * dt);
          this.value += this.velocity * dt;
          return this.value;
        }
      }

      // --------------------------------------------------------------------------
      // THREE.JS SCENE, CAMERA, LIGHTING & SHADOW GROUND SETUP
      // --------------------------------------------------------------------------
      const scene = new THREE.Scene();

      // Perspective camera positioned so Y = 0 aligns near the bottom edge of the screen
      const camera = new THREE.PerspectiveCamera(
        34,
        window.innerWidth / window.innerHeight,
        0.1,
        100
      );

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      container.appendChild(renderer.domElement);

      // Camera view modes: 'eye' (street level at bottom of viewport) vs 'elevated' (3/4 angle)
      let cameraMode = 'eye';
      const camPosTarget = new THREE.Vector3();
      const camLookTarget = new THREE.Vector3();
      let worldHalfWidthAtOrigin = 7.5; // Dynamically computed from FOV & aspect ratio

      function updateCameraFrustumTargets(immediate = false) {
        const aspect = window.innerWidth / window.innerHeight;
        camera.aspect = aspect;
        camera.updateProjectionMatrix();

        // Keep horizontal span comfortable regardless of screen aspect ratio
        const baseDist = aspect < 1.0 ? 15.5 : 11.2;
        const vFovRad = THREE.MathUtils.degToRad(camera.fov);
        const visibleHeight = 2 * Math.tan(vFovRad / 2) * baseDist;
        worldHalfWidthAtOrigin = (visibleHeight * aspect) * 0.5;

        if (cameraMode === 'eye') {
          // Place ground plane (Y = 0) near bottom 4% of the screen
          const lookY = visibleHeight * 0.43;
          camPosTarget.set(0, lookY + 0.38, baseDist);
          camLookTarget.set(0, lookY, 0);
        } else {
          // Slight 3/4 elevated view revealing Z-depth lanes & full ground shadows
          const lookY = visibleHeight * 0.36;
          camPosTarget.set(0, lookY + 2.45, baseDist * 1.06);
          camLookTarget.set(0, lookY - 0.15, 0);
        }

        if (immediate) {
          camera.position.copy(camPosTarget);
          camera.lookAt(camLookTarget);
        }
      }

      updateCameraFrustumTargets(true);

      window.addEventListener('resize', () => {
        renderer.setSize(window.innerWidth, window.innerHeight);
        updateCameraFrustumTargets(false);
      });

      // Three-Point / Daylight Outdoor Lighting Setup
      const hemiLight = new THREE.HemisphereLight(0xfffbeb, 0x64748b, 0.92);
      hemiLight.position.set(0, 12, 0);
      scene.add(hemiLight);

      const sunLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
      sunLight.position.set(5.5, 11.0, 7.5);
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.width = 2048;
      sunLight.shadow.mapSize.height = 2048;
      sunLight.shadow.camera.near = 2;
      sunLight.shadow.camera.far = 30;
      const shadowBound = 11;
      sunLight.shadow.camera.left = -shadowBound;
      sunLight.shadow.camera.right = shadowBound;
      sunLight.shadow.camera.top = 6;
      sunLight.shadow.camera.bottom = -4;
      sunLight.shadow.bias = -0.0005;
      sunLight.shadow.normalBias = 0.02;
      scene.add(sunLight);

      // Soft cool rim/back light for crisp 3D silhouette separation against light/dark pages
      const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.55);
      rimLight.position.set(-6, 5, -6);
      scene.add(rimLight);

      // Transparent Shadow-Catching Ground Plane at Y = 0
      const groundGeo = new THREE.PlaneGeometry(40, 12);
      const groundMat = new THREE.ShadowMaterial({
        opacity: 0.24
      });
      const groundMesh = new THREE.Mesh(groundGeo, groundMat);
      groundMesh.rotation.x = -Math.PI / 2;
      groundMesh.position.y = 0;
      groundMesh.receiveShadow = true;
      scene.add(groundMesh);

      // Subtle frosted glass sidewalk strip directly under their feet for spatial grounding
      const stripGeo = new THREE.PlaneGeometry(36, 1.75);
      const stripMat = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.08,
        depthWrite: false
      });
      const stripMesh = new THREE.Mesh(stripGeo, stripMat);
      stripMesh.rotation.x = -Math.PI / 2;
      stripMesh.position.set(0, 0.002, 0);
      scene.add(stripMesh);

      // --------------------------------------------------------------------------
      // 3D DUST PARTICLE SYSTEM (Footstep puffs, trip impact, clothes dusting)
      // --------------------------------------------------------------------------
      const dustGroup = new THREE.Group();
      scene.add(dustGroup);

      const dustGeo = new THREE.IcosahedronGeometry(0.055, 1);
      const dustParticles = [];

      function spawnDust3D(x, y, z, count = 4, spread = 0.35, upVel = 0.65, scaleMult = 1.0) {
        for (let i = 0; i < count; i++) {
          const mat = new THREE.MeshStandardMaterial({
            color: 0xd6cfc2,
            roughness: 0.95,
            metalness: 0.0,
            transparent: true,
            opacity: 0.52
          });
          const mesh = new THREE.Mesh(dustGeo, mat);
          mesh.position.set(
            x + (Math.random() - 0.5) * 0.14,
            y + 0.03 + Math.random() * 0.05,
            z + (Math.random() - 0.5) * 0.14
          );
          const initialScale = (0.65 + Math.random() * 0.7) * scaleMult;
          mesh.scale.setScalar(initialScale);
          dustGroup.add(mesh);

          dustParticles.push({
            mesh,
            vx: (Math.random() - 0.5) * spread * 2,
            vy: (0.3 + Math.random() * 0.7) * upVel,
            vz: (Math.random() - 0.5) * spread * 1.4,
            life: 0.45 + Math.random() * 0.35,
            maxLife: 0.8,
            scale: initialScale
          });
        }
      }

      function updateDust3D(dt) {
        for (let i = dustParticles.length - 1; i >= 0; i--) {
          const p = dustParticles[i];
          p.life -= dt;
          if (p.life <= 0) {
            dustGroup.remove(p.mesh);
            p.mesh.material.dispose();
            dustParticles.splice(i, 1);
            continue;
          }
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          p.vx *= Math.pow(0.15, dt);
          p.vz *= Math.pow(0.15, dt);
          p.vy = MathUtils3D.damp(p.vy, 0.12, 3, dt);

          p.scale += 0.85 * dt;
          p.mesh.scale.setScalar(p.scale);
          p.mesh.material.opacity = MathUtils3D.clamp((p.life / p.maxLife) * 0.5, 0, 0.5);
        }
      }

      // --------------------------------------------------------------------------
      // HELPER GEOMETRY BUILDERS FOR ORGANIC 3D LIMBS & CLOTHING
      // --------------------------------------------------------------------------
      function createCapsuleLimb(radiusTop, radiusBottom, length, material, radialSegs = 16) {
        const group = new THREE.Group();
        const cylLen = Math.max(0.01, length);
        const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, cylLen, radialSegs, 1);
        const mesh = new THREE.Mesh(geo, material);
        mesh.position.y = -cylLen * 0.5;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);

        // Top joint sphere
        const topSphere = new THREE.Mesh(
          new THREE.SphereGeometry(radiusTop, radialSegs, 12),
          material
        );
        topSphere.castShadow = true;
        group.add(topSphere);

        // Bottom joint sphere
        const botSphere = new THREE.Mesh(
          new THREE.SphereGeometry(radiusBottom, radialSegs, 12),
          material
        );
        botSphere.position.y = -cylLen;
        botSphere.castShadow = true;
        group.add(botSphere);

        return group;
      }

      // --------------------------------------------------------------------------
      // HIERARCHICAL 3D CHILD CHARACTER CLASS
      // --------------------------------------------------------------------------
      class ChildCharacter3D {
        constructor(config) {
          this.id = config.id;
          this.name = config.name;
          this.scale = config.scale; // Height scale: 0.82 (youngest) to 1.06 (oldest)
          this.zLane = config.zLane; // Dedicated depth lane so they never clip
          this.isSmallest = config.isSmallest || false;

          // Materials (Subtle satin roughness for realistic skin, cotton, and rubber soles)
          this.skinMat = new THREE.MeshStandardMaterial({
            color: config.skinColor,
            roughness: 0.62,
            metalness: 0.02
          });
          this.hairMat = new THREE.MeshStandardMaterial({
            color: config.hairColor,
            roughness: 0.78,
            metalness: 0.04
          });
          this.shirtMat = new THREE.MeshStandardMaterial({
            color: config.shirtColor,
            roughness: 0.82,
            metalness: 0.02
          });
          this.pantsMat = new THREE.MeshStandardMaterial({
            color: config.pantsColor,
            roughness: 0.86,
            metalness: 0.03
          });
          this.shoeMat = new THREE.MeshStandardMaterial({
            color: config.shoeColor,
            roughness: 0.55,
            metalness: 0.05
          });
          this.soleMat = new THREE.MeshStandardMaterial({
            color: 0xf8fafc,
            roughness: 0.7
          });
          this.accentMat = new THREE.MeshStandardMaterial({
            color: config.accentColor,
            roughness: 0.75
          });

          // Anatomical segment dimensions (in world meters, scaled by child height)
          const s = this.scale;
          this.dim = {
            hipHeight: 0.58 * s,
            pelvisWidth: 0.21 * s,
            lumbarLen: 0.17 * s,
            thoraxLen: 0.22 * s,
            shoulderWidth: 0.27 * s,
            neckLen: 0.065 * s,
            headRadius: 0.145 * s,
            upperArmLen: 0.19 * s,
            forearmLen: 0.18 * s,
            thighLen: 0.26 * s,
            shinLen: 0.25 * s,
            footLen: 0.15 * s,
            ankleHeight: 0.055 * s
          };

          this.buildSkeleton(config);

          // Kinematic & Biomechanical State
          this.pos = new THREE.Vector3(-8, 0, this.zLane);
          this.vel = new THREE.Vector3(0, 0, 0);
          this.yaw = Math.PI / 2; // +Math.PI/2 faces +X (right), 0 faces +Z (camera), -Math.PI/2 faces -X (left)
          this.bodyPitch = 0; // Forward pitch (0 = upright, ~1.48 rad = fallen on hands/knees)
          this.hipHeightOffset = 0;
          this.stridePhase = Math.random() * Math.PI * 2;
          this.strideFreq = 2.65 / Math.sqrt(s); // Smaller children have quicker cadence

          // Action & Emotion Blend Weights (0.0 to 1.0)
          this.crouchBlend = 0;
          this.helpReachBlend = 0;
          this.dustOffBlend = 0;
          this.dustOffTime = 0;
          this.waveBlend = 0;
          this.waveTime = 0;
          this.cheerBounceTime = 0;
          this.headLookYaw = 0;
          this.headLookPitch = 0;
          this.expression = 'happy'; // 'happy' | 'surprised' | 'determined' | 'waving'

          // Footstep dust tracking
          this.prevLeftStance = false;
          this.prevRightStance = false;

          // Secondary physics springs
          this.ponytailPitchSpring = new Spring1D(0, 140, 10);
          this.ponytailRollSpring = new Spring1D(0, 120, 9);
          this.hoodSpring = new Spring1D(0, 160, 12);
        }

        buildSkeleton(config) {
          const s = this.scale;
          const d = this.dim;

          // Root node (ground contact point directly beneath pelvis)
          this.root = new THREE.Group();
          scene.add(this.root);

          // Pelvis (center of mass hub)
          this.pelvis = new THREE.Group();
          this.pelvis.position.y = d.hipHeight;
          this.root.add(this.pelvis);

          // Pelvis / Shorts mesh
          const pelvisMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(0.11 * s, 0.125 * s, 0.14 * s, 18),
            this.pantsMat
          );
          pelvisMesh.scale.set(1.05, 1.0, 0.85);
          pelvisMesh.castShadow = true;
          pelvisMesh.receiveShadow = true;
          this.pelvis.add(pelvisMesh);

          // Lumbar Spine
          this.lumbar = new THREE.Group();
          this.lumbar.position.y = 0.05 * s;
          this.pelvis.add(this.lumbar);

          const abdomenMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(0.115 * s, 0.108 * s, d.lumbarLen, 18),
            this.shirtMat
          );
          abdomenMesh.position.y = d.lumbarLen * 0.5;
          abdomenMesh.scale.set(1.05, 1.0, 0.82);
          abdomenMesh.castShadow = true;
          abdomenMesh.receiveShadow = true;
          this.lumbar.add(abdomenMesh);

          // Thoracic Spine (Chest / Upper Torso)
          this.thorax = new THREE.Group();
          this.thorax.position.y = d.lumbarLen;
          this.lumbar.add(this.thorax);

          const chestMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(0.132 * s, 0.115 * s, d.thoraxLen, 18),
            this.shirtMat
          );
          chestMesh.position.y = d.thoraxLen * 0.5;
          chestMesh.scale.set(1.1, 1.0, 0.84);
          chestMesh.castShadow = true;
          chestMesh.receiveShadow = true;
          this.thorax.add(chestMesh);

          // Chest accent stripe / hoodie pocket
          const stripeMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(0.134 * s, 0.128 * s, 0.045 * s, 18),
            this.accentMat
          );
          stripeMesh.position.y = d.thoraxLen * 0.58;
          stripeMesh.scale.set(1.11, 1.0, 0.85);
          this.thorax.add(stripeMesh);

          // Optional 3D Backpack or Hoodie Collar
          if (config.hasBackpack) {
            this.backpack = new THREE.Group();
            this.backpack.position.set(0, d.thoraxLen * 0.55, -0.11 * s);
            const packBody = new THREE.Mesh(
              new THREE.BoxGeometry(0.18 * s, 0.22 * s, 0.09 * s),
              this.accentMat
            );
            packBody.castShadow = true;
            this.backpack.add(packBody);
            this.thorax.add(this.backpack);
          } else if (config.hasHood) {
            this.hood = new THREE.Group();
            this.hood.position.set(0, d.thoraxLen - 0.01 * s, -0.07 * s);
            const hoodMesh = new THREE.Mesh(
              new THREE.SphereGeometry(0.105 * s, 14, 12),
              this.accentMat
            );
            hoodMesh.scale.set(1.15, 0.72, 0.95);
            hoodMesh.castShadow = true;
            this.hood.add(hoodMesh);
            this.thorax.add(this.hood);
          }

          // Neck & Head
          this.neck = new THREE.Group();
          this.neck.position.y = d.thoraxLen;
          this.thorax.add(this.neck);

          const neckMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(0.046 * s, 0.054 * s, d.neckLen, 14),
            this.skinMat
          );
          neckMesh.position.y = d.neckLen * 0.5;
          neckMesh.castShadow = true;
          this.neck.add(neckMesh);

          this.head = new THREE.Group();
          this.head.position.y = d.neckLen;
          this.neck.add(this.head);

          // Cranium (slightly stylized child proportions)
          const cranium = new THREE.Mesh(
            new THREE.SphereGeometry(d.headRadius, 24, 20),
            this.skinMat
          );
          cranium.position.y = d.headRadius * 0.92;
          cranium.scale.set(0.96, 1.03, 1.0);
          cranium.castShadow = true;
          cranium.receiveShadow = true;
          this.head.add(cranium);

          // Ears
          [-1, 1].forEach((side) => {
            const ear = new THREE.Mesh(
              new THREE.SphereGeometry(0.028 * s, 10, 10),
              this.skinMat
            );
            ear.position.set(side * d.headRadius * 0.94, d.headRadius * 0.88, -0.01 * s);
            ear.scale.set(0.55, 1.0, 0.8);
            this.head.add(ear);
          });

          // Expressive 3D Eyes, Brows, Rosy Cheeks & Mouth
          this.buildFaceFeatures(s, d.headRadius);

          // 3D Hair Styling + Spring-Damped Ponytail
          this.buildHair(config.hairStyle, s, d.headRadius);

          // Left & Right Arms (Shoulder -> Elbow -> Wrist/Hand)
          this.leftArm = this.buildArm(-1, s, d);
          this.rightArm = this.buildArm(1, s, d);

          // Left & Right Legs (Hip -> Knee -> Ankle -> Foot/Toes)
          this.leftLeg = this.buildLeg(-1, s, d);
          this.rightLeg = this.buildLeg(1, s, d);
        }

        buildFaceFeatures(s, r) {
          const eyeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25 });
          const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
          const cheekMat = new THREE.MeshBasicMaterial({
            color: 0xf472b6,
            transparent: true,
            opacity: 0.35
          });

          this.eyes = [];
          [-1, 1].forEach((side) => {
            const eyeGroup = new THREE.Group();
            eyeGroup.position.set(side * r * 0.36, r * 0.94, r * 0.88);

            const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.022 * s, 12, 12), eyeWhiteMat);
            sclera.scale.set(1.0, 1.15, 0.6);
            eyeGroup.add(sclera);

            const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.015 * s, 12, 12), eyeMat);
            pupil.position.z = 0.008 * s;
            pupil.scale.set(1.0, 1.15, 0.6);
            eyeGroup.add(pupil);

            this.head.add(eyeGroup);
            this.eyes.push(eyeGroup);

            // Rosy cheek
            const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.026 * s, 10, 10), cheekMat);
            cheek.position.set(side * r * 0.52, r * 0.74, r * 0.82);
            cheek.scale.set(1.1, 0.75, 0.45);
            this.head.add(cheek);
          });

          // Smile / Surprised Mouth
          const mouthMat = new THREE.MeshStandardMaterial({ color: 0x9f1239, roughness: 0.5 });
          this.smileMesh = new THREE.Mesh(
            new THREE.TorusGeometry(0.026 * s, 0.0065 * s, 8, 16, Math.PI * 0.85),
            mouthMat
          );
          this.smileMesh.position.set(0, r * 0.66, r * 0.91);
          this.smileMesh.rotation.z = Math.PI * 1.075;
          this.head.add(this.smileMesh);

          this.surprisedMouthMesh = new THREE.Mesh(
            new THREE.SphereGeometry(0.018 * s, 12, 12),
            mouthMat
          );
          this.surprisedMouthMesh.position.set(0, r * 0.62, r * 0.92);
          this.surprisedMouthMesh.scale.set(0.9, 1.2, 0.5);
          this.surprisedMouthMesh.visible = false;
          this.head.add(this.surprisedMouthMesh);
        }

        buildHair(style, s, r) {
          const hairCap = new THREE.Mesh(
            new THREE.SphereGeometry(r * 1.04, 22, 18, 0, Math.PI * 2, 0, Math.PI * 0.58),
            this.hairMat
          );
          hairCap.position.y = r * 0.96;
          hairCap.rotation.x = -0.22;
          hairCap.castShadow = true;
          this.head.add(hairCap);

          if (style === 'ponytail') {
            this.ponytailPivot = new THREE.Group();
            this.ponytailPivot.position.set(0, r * 1.15, -r * 0.92);

            const tie = new THREE.Mesh(
              new THREE.TorusGeometry(0.026 * s, 0.009 * s, 8, 14),
              this.accentMat
            );
            this.ponytailPivot.add(tie);

            const tail = new THREE.Mesh(
              new THREE.ConeGeometry(0.048 * s, 0.21 * s, 14),
              this.hairMat
            );
            tail.position.set(0, -0.09 * s, -0.03 * s);
            tail.rotation.x = -0.35;
            tail.castShadow = true;
            this.ponytailPivot.add(tail);

            this.head.add(this.ponytailPivot);
          } else if (style === 'curly') {
            for (let i = 0; i < 14; i++) {
              const phi = (i / 14) * Math.PI * 2;
              const puff = new THREE.Mesh(
                new THREE.SphereGeometry(0.046 * s, 10, 10),
                this.hairMat
              );
              puff.position.set(
                Math.cos(phi) * r * 0.86,
                r * (1.1 + (i % 3) * 0.14),
                Math.sin(phi) * r * 0.86
              );
              puff.castShadow = true;
              this.head.add(puff);
            }
          } else if (style === 'spiky') {
            for (let i = 0; i < 7; i++) {
              const spike = new THREE.Mesh(
                new THREE.ConeGeometry(0.036 * s, 0.095 * s, 8),
                this.hairMat
              );
              const angle = ((i - 3) / 3) * 0.55;
              spike.position.set(Math.sin(angle) * r * 0.55, r * 1.65, Math.cos(angle) * r * 0.25);
              spike.rotation.z = -angle * 0.8;
              spike.rotation.x = 0.25;
              spike.castShadow = true;
              this.head.add(spike);
            }
          }
        }

        buildArm(side, s, d) {
          const shoulder = new THREE.Group();
          shoulder.position.set(side * (d.shoulderWidth * 0.52), d.thoraxLen * 0.86, 0);
          this.thorax.add(shoulder);

          // Sleeve cap
          const sleeve = createCapsuleLimb(0.046 * s, 0.038 * s, d.upperArmLen * 0.55, this.shirtMat, 14);
          shoulder.add(sleeve);

          // Upper arm skin
          const upperArm = createCapsuleLimb(0.037 * s, 0.032 * s, d.upperArmLen, this.skinMat, 14);
          shoulder.add(upperArm);

          // Elbow pivot
          const elbow = new THREE.Group();
          elbow.position.y = -d.upperArmLen;
          shoulder.add(elbow);

          const forearm = createCapsuleLimb(0.032 * s, 0.026 * s, d.forearmLen, this.skinMat, 14);
          elbow.add(forearm);

          // Hand
          const hand = new THREE.Mesh(
            new THREE.SphereGeometry(0.033 * s, 12, 12),
            this.skinMat
          );
          hand.position.y = -d.forearmLen - 0.015 * s;
          hand.scale.set(0.85, 1.15, 0.65);
          hand.castShadow = true;
          elbow.add(hand);

          return { shoulder, elbow, hand, side };
        }

        buildLeg(side, s, d) {
          const hip = new THREE.Group();
          hip.position.set(side * (d.pelvisWidth * 0.44), -0.02 * s, 0);
          this.pelvis.add(hip);

          // Shorts leg cuff
          const shortsLeg = createCapsuleLimb(0.064 * s, 0.056 * s, d.thighLen * 0.52, this.pantsMat, 16);
          hip.add(shortsLeg);

          // Thigh
          const thigh = createCapsuleLimb(0.054 * s, 0.044 * s, d.thighLen, this.skinMat, 16);
          hip.add(thigh);

          // Knee pivot
          const knee = new THREE.Group();
          knee.position.y = -d.thighLen;
          hip.add(knee);

          const shin = createCapsuleLimb(0.043 * s, 0.034 * s, d.shinLen, this.skinMat, 16);
          knee.add(shin);

          // Sock cuff
          const sock = createCapsuleLimb(0.037 * s, 0.036 * s, 0.05 * s, this.soleMat, 14);
          sock.position.y = -d.shinLen + 0.05 * s;
          knee.add(sock);

          // Ankle pivot
          const ankle = new THREE.Group();
          ankle.position.y = -d.shinLen;
          knee.add(ankle);

          // Articulated Sneaker (Heel/Midfoot + Toe Box)
          const shoeBody = new THREE.Mesh(
            new THREE.BoxGeometry(0.078 * s, 0.052 * s, 0.11 * s),
            this.shoeMat
          );
          shoeBody.position.set(0, -0.024 * s, 0.02 * s);
          shoeBody.castShadow = true;
          shoeBody.receiveShadow = true;
          ankle.add(shoeBody);

          const midSole = new THREE.Mesh(
            new THREE.BoxGeometry(0.082 * s, 0.016 * s, 0.114 * s),
            this.soleMat
          );
          midSole.position.set(0, -0.046 * s, 0.02 * s);
          ankle.add(midSole);

          // Toe-off pivot at ball of foot
          const toePivot = new THREE.Group();
          toePivot.position.set(0, -0.046 * s, 0.074 * s);
          ankle.add(toePivot);

          const toeCap = new THREE.Mesh(
            new THREE.SphereGeometry(0.039 * s, 14, 12),
            this.shoeMat
          );
          toeCap.position.set(0, 0.018 * s, 0.022 * s);
          toeCap.scale.set(1.0, 0.62, 1.25);
          toeCap.castShadow = true;
          toePivot.add(toeCap);

          return { hip, knee, ankle, toePivot, side };
        }

        reset(x, z) {
          this.pos.set(x, 0, z);
          this.vel.set(0, 0, 0);
          this.yaw = Math.PI / 2;
          this.bodyPitch = 0;
          this.hipHeightOffset = 0;
          this.crouchBlend = 0;
          this.helpReachBlend = 0;
          this.dustOffBlend = 0;
          this.dustOffTime = 0;
          this.waveBlend = 0;
          this.waveTime = 0;
          this.cheerBounceTime = 0;
          this.headLookYaw = 0;
          this.headLookPitch = 0;
          this.expression = 'happy';
          this.updateTransform();
        }

        /**
         * Updates biomechanical gait, joint angles, secondary springs, and ground contact
         */
        update(dt) {
          const s = this.scale;
          const d = this.dim;

          // Integrate position
          this.pos.addScaledVector(this.vel, dt);

          const horizontalSpeed = Math.hypot(this.vel.x, this.vel.z);
          const runFactor = MathUtils3D.clamp(horizontalSpeed / 2.35, 0, 1.25);

          // Advance running stride cycle proportional to ground speed
          if (horizontalSpeed > 0.08 && this.bodyPitch < 0.35) {
            const cadenceMult = MathUtils3D.clamp(horizontalSpeed / 2.1, 0.45, 1.35);
            this.stridePhase += dt * Math.PI * 2 * this.strideFreq * cadenceMult;
          } else {
            // Settle stride smoothly back to neutral standing phase
            const nearestZero = Math.round(this.stridePhase / (Math.PI * 2)) * Math.PI * 2;
            this.stridePhase = MathUtils3D.damp(this.stridePhase, nearestZero, 8, dt);
          }

          // 1. Center-of-Mass Vertical Flight & Compression Bounce
          // Two peaks per full stride cycle (flight phase after each toe-off)
          let comBounce = 0;
          if (horizontalSpeed > 0.1 && this.bodyPitch < 0.3) {
            comBounce = Math.sin(this.stridePhase * 2 - Math.PI * 0.35) * 0.036 * s * Math.min(runFactor, 1);
          }
          if (this.cheerBounceTime > 0) {
            comBounce += Math.abs(Math.sin(this.cheerBounceTime * 7.5)) * 0.075 * s;
          }

          // Crouch & fall vertical lowering
          const crouchDrop = this.crouchBlend * 0.18 * s;
          const activeHipHeight = d.hipHeight + comBounce - crouchDrop + this.hipHeightOffset;

          // 2. Pelvis Biomechanics:
          // - Yaw counter-rotation (pelvis rotates forward on the swing leg side)
          // - Roll (Trendelenburg lateral hip drop during stance)
          // - Forward tilt proportional to running speed
          const p = this.stridePhase;
          const pelvisYaw = Math.sin(p) * 0.16 * Math.min(runFactor, 1);
          const pelvisRoll = Math.cos(p) * 0.065 * Math.min(runFactor, 1);
          const forwardLean =
            0.04 +
            runFactor * 0.16 +
            this.crouchBlend * 0.48 +
            this.dustOffBlend * 0.32;

          this.pelvis.position.y = activeHipHeight;
          this.pelvis.rotation.set(forwardLean, pelvisYaw, pelvisRoll);

          // 3. Spine Counter-Rotation (Thoracic Twist opposing Pelvis Yaw)
          this.lumbar.rotation.set(
            this.crouchBlend * 0.22 + this.dustOffBlend * 0.18,
            -pelvisYaw * 0.75,
            -pelvisRoll * 0.5
          );
          this.thorax.rotation.set(
            this.crouchBlend * 0.18,
            -pelvisYaw * 0.85,
            -pelvisRoll * 0.4
          );

          // 4. Head Stabilization (Vestibulo-ocular reflex keeps head level & looking at target)
          this.neck.rotation.set(
            -forwardLean * 0.55 - this.crouchBlend * 0.35 + this.headLookPitch,
            pelvisYaw * 0.6 + this.headLookYaw,
            0
          );
          this.head.rotation.set(
            Math.sin(p * 2) * 0.03 * Math.min(runFactor, 1),
            0,
            0
          );

          // 5. Biomechanical Leg Articulation (Asymmetric Swing vs. Stance + Heel-to-Toe Roll)
          this.updateLegKinematics(this.leftLeg, p, runFactor);
          this.updateLegKinematics(this.rightLeg, p + Math.PI, runFactor);

          // Emit subtle 3D footstep dust on heel strike
          if (horizontalSpeed > 0.75 && this.bodyPitch < 0.2) {
            const leftStance = Math.sin(p) > 0.65;
            const rightStance = Math.sin(p + Math.PI) > 0.65;
            if (leftStance && !this.prevLeftStance) {
              spawnDust3D(this.pos.x, 0, this.pos.z - 0.08 * s, 2, 0.22, 0.45, 0.75 * s);
            }
            if (rightStance && !this.prevRightStance) {
              spawnDust3D(this.pos.x, 0, this.pos.z + 0.08 * s, 2, 0.22, 0.45, 0.75 * s);
            }
            this.prevLeftStance = leftStance;
            this.prevRightStance = rightStance;
          }

          // 6. Biomechanical Arm Swing & Expressive Gestures (Helping, Dusting, Waving)
          this.updateArmKinematics(this.leftArm, p + Math.PI, runFactor, dt);
          this.updateArmKinematics(this.rightArm, p, runFactor, dt);

          // 7. Secondary Spring-Damper Physics (Ponytail & Hoodie)
          const pitchTarget = runFactor * 0.55 + comBounce * 5.5 + this.bodyPitch * 0.4;
          const rollTarget = Math.sin(p) * 0.35 * runFactor;
          const tailPitch = this.ponytailPitchSpring.step(pitchTarget, dt);
          const tailRoll = this.ponytailRollSpring.step(rollTarget, dt);

          if (this.ponytailPivot) {
            this.ponytailPivot.rotation.x = tailPitch;
            this.ponytailPivot.rotation.z = tailRoll;
          }
          if (this.hood) {
            this.hood.rotation.x = this.hoodSpring.step(runFactor * 0.28 + comBounce * 3.0, dt);
          }

          // 8. Facial Expression Update
          this.updateExpression();

          // 9. Root World Transform
          this.updateTransform();
        }

        updateLegKinematics(leg, phase, runFactor) {
          const rf = Math.min(runFactor, 1.15);
          const sCycle = Math.sin(phase); // +1 = foot forward (heel strike), -1 = foot back (toe-off)
          const cCycle = Math.cos(phase); // +1 = mid-swing (high knee), -1 = mid-stance

          // Hip flexion/extension: higher knee drive forward than backward extension
          let hipPitch = (-sCycle * 0.68 - Math.max(0, cCycle) * 0.28) * rf;
          // Knee flexion: deep flexion during swing recovery (~1.45 rad), slight cushion bend in stance (~0.25 rad)
          let kneePitch = (Math.max(0, cCycle) * 1.38 + Math.max(0, -cCycle) * 0.22 + 0.14) * rf;
          // Ankle dorsiflexion in swing & plantarflexion push-off at toe-off
          let anklePitch = (sCycle * 0.28 - Math.max(0, cCycle) * 0.22) * rf;
          // Toe box bends upward during late stance toe-off
          let toePitch = Math.max(0, -sCycle) * 0.52 * rf;

          // Crouch blend (deep knee & hip flexion when helpers kneel to lift friend)
          if (this.crouchBlend > 0.001) {
            const stagger = leg.side === -1 ? 0.18 : -0.12;
            hipPitch = MathUtils3D.lerp(hipPitch, -0.95 + stagger, this.crouchBlend);
            kneePitch = MathUtils3D.lerp(kneePitch, 1.48, this.crouchBlend);
            anklePitch = MathUtils3D.lerp(anklePitch, -0.52 - stagger * 0.5, this.crouchBlend);
            toePitch = MathUtils3D.lerp(toePitch, 0.25, this.crouchBlend);
          }

          // Dust-off stance (slight athletic knee bend while brushing off pants)
          if (this.dustOffBlend > 0.001) {
            hipPitch = MathUtils3D.lerp(hipPitch, -0.34, this.dustOffBlend);
            kneePitch = MathUtils3D.lerp(kneePitch, 0.46, this.dustOffBlend);
            anklePitch = MathUtils3D.lerp(anklePitch, -0.14, this.dustOffBlend);
          }

          // Fallen pose (legs extended back after tripping)
          if (this.bodyPitch > 0.2) {
            const fallFactor = MathUtils3D.clamp((this.bodyPitch - 0.2) / 1.25, 0, 1);
            hipPitch = MathUtils3D.lerp(hipPitch, 0.25 + leg.side * 0.12, fallFactor);
            kneePitch = MathUtils3D.lerp(kneePitch, 0.45, fallFactor);
          }

          // Slight natural hip abduction when standing facing camera
          const hipRoll = leg.side * 0.045 * (1 - rf * 0.5);

          leg.hip.rotation.set(hipPitch, 0, hipRoll);
          leg.knee.rotation.set(kneePitch, 0, 0);
          leg.ankle.rotation.set(anklePitch, 0, -hipRoll);
          leg.toePivot.rotation.set(-toePitch, 0, 0);
        }

        updateArmKinematics(arm, oppPhase, runFactor, dt) {
          const rf = Math.min(runFactor, 1.15);
          const swing = Math.sin(oppPhase);

          // Natural running arm swing (elbows bent ~90 deg, swinging slightly inward across chest)
          let shoulderPitch = -swing * 0.78 * rf + 0.08 * (1 - rf);
          let shoulderRoll = arm.side * (0.14 + 0.06 * rf);
          let shoulderYaw = -swing * 0.18 * arm.side * rf;
          let elbowPitch = -(0.28 + (1.28 + swing * 0.25) * rf);

          // Fallen bracing hands on ground
          if (this.bodyPitch > 0.25) {
            const fallFactor = MathUtils3D.clamp((this.bodyPitch - 0.25) / 1.2, 0, 1);
            shoulderPitch = MathUtils3D.lerp(shoulderPitch, -1.25, fallFactor);
            elbowPitch = MathUtils3D.lerp(elbowPitch, -0.35, fallFactor);
          }

          // Helpers reaching forward to lift fallen child
          if (this.helpReachBlend > 0.001) {
            shoulderPitch = MathUtils3D.lerp(shoulderPitch, -1.12, this.helpReachBlend);
            shoulderRoll = MathUtils3D.lerp(shoulderRoll, -arm.side * 0.14, this.helpReachBlend);
            elbowPitch = MathUtils3D.lerp(elbowPitch, -0.45, this.helpReachBlend);
          }

          // Brushing / dusting off thighs and knees with both hands
          if (this.dustOffBlend > 0.001) {
            const pat = Math.sin(this.dustOffTime * 19 + (arm.side === 1 ? 0 : Math.PI));
            const dustShoulderPitch = -0.58 + pat * 0.22;
            const dustShoulderRoll = -arm.side * 0.16;
            const dustElbowPitch = -0.85 - pat * 0.25;

            shoulderPitch = MathUtils3D.lerp(shoulderPitch, dustShoulderPitch, this.dustOffBlend);
            shoulderRoll = MathUtils3D.lerp(shoulderRoll, dustShoulderRoll, this.dustOffBlend);
            elbowPitch = MathUtils3D.lerp(elbowPitch, dustElbowPitch, this.dustOffBlend);
          }

          // Warm multi-wave gesture toward camera (right arm raised high, waving side-to-side)
          if (this.waveBlend > 0.001 && arm.side === 1) {
            const waveOsc = Math.sin(this.waveTime * 10.5);
            const waveShoulderPitch = -0.35;
            const waveShoulderRoll = 2.45 + waveOsc * 0.28;
            const waveElbowPitch = -0.55 + waveOsc * 0.35;

            shoulderPitch = MathUtils3D.lerp(shoulderPitch, waveShoulderPitch, this.waveBlend);
            shoulderRoll = MathUtils3D.lerp(shoulderRoll, waveShoulderRoll, this.waveBlend);
            elbowPitch = MathUtils3D.lerp(elbowPitch, waveElbowPitch, this.waveBlend);
          }

          arm.shoulder.rotation.set(shoulderPitch, shoulderYaw, shoulderRoll);
          arm.elbow.rotation.set(elbowPitch, 0, 0);
        }

        updateExpression() {
          const isSurprised = this.expression === 'surprised';
          this.smileMesh.visible = !isSurprised;
          this.surprisedMouthMesh.visible = isSurprised;

          this.eyes.forEach((eye) => {
            if (this.expression === 'waving') {
              // Happy squinted smiling eyes
              eye.scale.set(1.15, 0.55, 1.0);
            } else if (isSurprised) {
              eye.scale.set(1.22, 1.25, 1.0);
            } else {
              eye.scale.set(1.0, 1.0, 1.0);
            }
          });
        }

        updateTransform() {
          this.root.position.copy(this.pos);
          this.root.rotation.set(0, this.yaw, 0);
          // Apply forward trip/fall rotation around local hip/ankle axis
          if (this.bodyPitch > 0.001) {
            this.pelvis.rotation.x += this.bodyPitch;
            this.pelvis.position.y = MathUtils3D.lerp(
              this.pelvis.position.y,
              0.16 * this.scale,
              MathUtils3D.clamp(this.bodyPitch / 1.45, 0, 1)
            );
          }
        }
      }

      // --------------------------------------------------------------------------
      // INSTANTIATE THE 4 DIVERSE 3D CHILDREN
      // --------------------------------------------------------------------------
      const children3D = [
        new ChildCharacter3D({
          id: 0,
          name: 'Maya (Leader)',
          scale: 1.06,
          zLane: -0.22,
          skinColor: 0xf4c29f,
          hairColor: 0x3b2314,
          hairStyle: 'ponytail',
          shirtColor: 0xf43f5e,
          pantsColor: 0x1e293b,
          shoeColor: 0x38bdf8,
          accentColor: 0xfacc15,
          hasBackpack: true
        }),
        new ChildCharacter3D({
          id: 1,
          name: 'Leo',
          scale: 1.0,
          zLane: 0.24,
          skinColor: 0x8d5524,
          hairColor: 0x171717,
          hairStyle: 'curly',
          shirtColor: 0x0ea5e9,
          pantsColor: 0x334155,
          shoeColor: 0xf97316,
          accentColor: 0xf8fafc,
          hasHood: true
        }),
        new ChildCharacter3D({
          id: 2,
          name: 'Sam',
          scale: 0.94,
          zLane: -0.02,
          skinColor: 0xe0ac69,
          hairColor: 0x78350f,
          hairStyle: 'spiky',
          shirtColor: 0x10b981,
          pantsColor: 0x1e3a8a,
          shoeColor: 0xf43f5e,
          accentColor: 0xa7f3d0,
          hasBackpack: true
        }),
        new ChildCharacter3D({
          id: 3,
          name: 'Toby (Smallest)',
          scale: 0.82,
          zLane: 0.14,
          skinColor: 0xffdbac,
          hairColor: 0xb45309,
          hairStyle: 'smooth',
          shirtColor: 0xf59e0b,
          pantsColor: 0x475569,
          shoeColor: 0xef4444,
          accentColor: 0x38bdf8,
          hasHood: true,
          isSmallest: true
        })
      ];

      // --------------------------------------------------------------------------
      // 3D NARRATIVE CHOREOGRAPHY STATE MACHINE
      // --------------------------------------------------------------------------
      const SceneState = {
        IDLE_WAITING: 'IDLE_WAITING',
        RUNNING_IN: 'RUNNING_IN',
        TRIP_AND_FALL: 'TRIP_AND_FALL',
        HELPERS_RETURN: 'HELPERS_RETURN',
        HELPING_UP: 'HELPING_UP',
        DUST_AND_WAVE: 'DUST_AND_WAVE',
        RESUME_RUNNING: 'RESUME_RUNNING'
      };

      const director = {
        state: SceneState.IDLE_WAITING,
        stateTime: 0,
        tripX: 0,
        impactDustSpawned: false
      };

      function scheduleIdleTimer() {
        window.clearTimeout(idleTimer);

        if (!document.hidden && !reducedMotionPreference.matches) {
          idleTimer = window.setTimeout(startSequence, 10000);
        }
      }

      function transitionScene(nextState, caption) {
        director.state = nextState;
        director.stateTime = 0;
        if (caption && sceneCaptionEl) {
          sceneCaptionEl.textContent = caption;
        }
      }

      function startSequence() {
        if (document.hidden || reducedMotionPreference.matches) {
          return;
        }

        window.clearTimeout(idleTimer);
        container.classList.add('is-visible');

        const spawnEdgeX = -worldHalfWidthAtOrigin - 1.1;
        const xOffsets = [0, -0.85, -1.65, -2.55];

        children3D.forEach((child, idx) => {
          child.reset(spawnEdgeX + xOffsets[idx], child.zLane);
          child.root.visible = true;
        });

        director.tripX = MathUtils3D.clamp(-0.25, -worldHalfWidthAtOrigin * 0.35, worldHalfWidthAtOrigin * 0.25);
        director.impactDustSpawned = false;

        transitionScene(
          SceneState.RUNNING_IN,
          'Four children run playfully across the bottom of the screen in staggered 3D lanes...'
        );
        startAnimationLoop();
      }

      function updateDirector(dt) {
        director.stateTime += dt;

        const maya = children3D[0];
        const leo = children3D[1];
        const sam = children3D[2];
        const toby = children3D[3]; // Smallest child at the back

        switch (director.state) {
          case SceneState.IDLE_WAITING: {
            children3D.forEach((c) => {
              c.root.visible = false;
            });
            break;
          }

          // 1. All four children run from left to right
          case SceneState.RUNNING_IN: {
            const targetSpeeds = [2.42, 2.38, 2.34, 2.30];
            children3D.forEach((child, idx) => {
              child.yaw = MathUtils3D.dampAngle(child.yaw, Math.PI / 2, 8, dt);
              child.vel.x = MathUtils3D.damp(child.vel.x, targetSpeeds[idx], 6, dt);
              child.vel.z = MathUtils3D.damp(child.vel.z, (child.zLane - child.pos.z) * 3, 6, dt);
              child.expression = 'happy';
            });

            if (toby.pos.x >= director.tripX) {
              toby.expression = 'surprised';
              transitionScene(
                SceneState.TRIP_AND_FALL,
                'Toby catches his toe near center-screen and tumbles forward onto his hands and knees!'
              );
            }
            break;
          }

          // 2. Smallest child trips forward with momentum; older children brake & turn around in 3D
          case SceneState.TRIP_AND_FALL: {
            const t = director.stateTime;

            // Toby pitches forward onto hands & knees and slides slightly
            const fallP = MathUtils3D.clamp(t / 0.42, 0, 1);
            toby.bodyPitch = MathUtils3D.easeOutCubic(fallP) * 1.42;
            toby.vel.x = MathUtils3D.damp(toby.vel.x, 0, 6.2, dt);

            if (fallP >= 0.8 && !director.impactDustSpawned) {
              director.impactDustSpawned = true;
              spawnDust3D(toby.pos.x + 0.22, 0, toby.pos.z, 10, 0.55, 0.85, 1.25);
            }

            // Older kids have a natural human reaction delay, decelerate, and turn 180° in 3D
            [maya, leo, sam].forEach((child, i) => {
              const delay = 0.22 + i * 0.07;
              if (t < delay) {
                child.vel.x = MathUtils3D.damp(child.vel.x, 2.25, 4, dt);
              } else {
                child.vel.x = MathUtils3D.damp(child.vel.x, 0, 7.5, dt);
                child.expression = 'surprised';
                if (Math.abs(child.vel.x) < 0.45) {
                  child.yaw = MathUtils3D.dampAngle(child.yaw, -Math.PI / 2, 7.5, dt);
                }
              }
            });

            if (t >= 1.15) {
              transitionScene(
                SceneState.HELPERS_RETURN,
                'The older kids notice immediately, turn around, and jog back to help him!'
              );
            }
            break;
          }

          // 3. The 3 older children jog back and gather around Toby in 3D space
          case SceneState.HELPERS_RETURN: {
            toby.vel.set(0, 0, 0);
            toby.bodyPitch = 1.42;

            // Target 3D positions around Toby (offset in X and Z so nobody overlaps)
            const destinations = [
              { x: toby.pos.x + 0.46, z: toby.zLane - 0.14 }, // Maya (front-right)
              { x: toby.pos.x + 0.72, z: toby.zLane + 0.24 }, // Leo (watching closely)
              { x: toby.pos.x - 0.44, z: toby.zLane - 0.16 }  // Sam (behind-left)
            ];

            let allArrived = true;
            [maya, leo, sam].forEach((child, idx) => {
              const dest = destinations[idx];
              const dx = dest.x - child.pos.x;
              const dz = dest.z - child.pos.z;
              const dist = Math.hypot(dx, dz);

              if (dist > 0.08) {
                allArrived = false;
                const moveAngle = Math.atan2(dx, dz);
                child.yaw = MathUtils3D.dampAngle(child.yaw, moveAngle, 9, dt);
                const speed = MathUtils3D.clamp(dist * 3.8, 0.75, 2.1);
                child.vel.x = MathUtils3D.damp(child.vel.x, (dx / dist) * speed, 8, dt);
                child.vel.z = MathUtils3D.damp(child.vel.z, (dz / dist) * speed, 8, dt);
              } else {
                child.vel.x = MathUtils3D.damp(child.vel.x, 0, 12, dt);
                child.vel.z = MathUtils3D.damp(child.vel.z, 0, 12, dt);
                // Turn to face Toby
                const lookAtToby = Math.atan2(toby.pos.x - child.pos.x, toby.pos.z - child.pos.z);
                child.yaw = MathUtils3D.dampAngle(child.yaw, lookAtToby, 9, dt);
              }
            });

            if (allArrived || director.stateTime > 1.9) {
              transitionScene(
                SceneState.HELPING_UP,
                'Maya and Sam crouch down with natural knee flexion and pull Toby back to his feet.'
              );
            }
            break;
          }

          // 4. Maya & Sam bend down and reach out to lift Toby upright
          case SceneState.HELPING_UP: {
            const t = director.stateTime;
            const duration = 1.45;
            const p = MathUtils3D.clamp(t / duration, 0, 1);

            const crouchCurve = Math.sin(p * Math.PI);
            [maya, sam].forEach((helper) => {
              helper.vel.set(0, 0, 0);
              helper.crouchBlend = crouchCurve * 0.92;
              helper.helpReachBlend = crouchCurve;
              helper.expression = 'happy';
            });

            leo.vel.set(0, 0, 0);
            leo.crouchBlend = crouchCurve * 0.3;
            leo.expression = 'happy';

            // Smoothly lift Toby upright
            const liftEase = MathUtils3D.easeInOutQuad(MathUtils3D.clamp((p - 0.12) / 0.88, 0, 1));
            toby.bodyPitch = (1 - liftEase) * 1.42;
            if (p > 0.45) {
              toby.expression = 'happy';
            }

            if (p >= 1) {
              toby.bodyPitch = 0;
              [maya, leo, sam].forEach((h) => {
                h.crouchBlend = 0;
                h.helpReachBlend = 0;
              });
              transitionScene(
                SceneState.DUST_AND_WAVE,
                'Back on his feet! Toby brushes off his knees, turns to you, and waves hello!'
              );
            }
            break;
          }

          // 5. Toby dusts off his knees/shorts, turns toward the camera, and waves warmly
          case SceneState.DUST_AND_WAVE: {
            const t = director.stateTime;

            // Older kids turn toward the viewer / Toby and cheer happily
            [maya, leo, sam].forEach((child, idx) => {
              child.vel.set(0, 0, 0);
              const cameraAngle = Math.atan2(-child.pos.x * 0.15, 1.0);
              child.yaw = MathUtils3D.dampAngle(child.yaw, cameraAngle, 6, dt);
              child.expression = 'happy';
              if (t > 1.5 && t < 2.25) {
                child.cheerBounceTime = t - 1.5 + idx * 0.12;
              } else {
                child.cheerBounceTime = 0;
              }
            });

            // Toby turns directly toward the camera (yaw = 0 faces +Z viewer)
            toby.vel.set(0, 0, 0);
            toby.yaw = MathUtils3D.dampAngle(toby.yaw, 0, 7, dt);

            // Phase A (0.0s - 1.15s): Brushes dust off knees & shorts with both hands
            if (t < 1.15) {
              toby.dustOffBlend = MathUtils3D.damp(toby.dustOffBlend, 1.0, 10, dt);
              toby.dustOffTime = t;
              toby.waveBlend = 0;
              toby.expression = 'determined';
              toby.headLookPitch = 0.25;

              if (Math.random() < 14 * dt) {
                spawnDust3D(
                  toby.pos.x + (Math.random() - 0.5) * 0.18,
                  0.22 * toby.scale,
                  toby.pos.z + 0.1,
                  1,
                  0.28,
                  0.35,
                  0.65
                );
              }
            }
            // Phase B (1.15s - 2.85s): Looks up at viewer, smiles, and waves warmly!
            else {
              toby.dustOffBlend = MathUtils3D.damp(toby.dustOffBlend, 0, 10, dt);
              toby.headLookPitch = MathUtils3D.damp(toby.headLookPitch, -0.06, 8, dt);
              toby.waveBlend = MathUtils3D.damp(toby.waveBlend, 1.0, 9, dt);
              toby.waveTime = t - 1.15;
              toby.expression = 'waving';
            }

            if (t >= 2.95) {
              children3D.forEach((c) => {
                c.dustOffBlend = 0;
                c.waveBlend = 0;
                c.cheerBounceTime = 0;
                c.headLookPitch = 0;
                c.expression = 'happy';
              });
              transitionScene(
                SceneState.RESUME_RUNNING,
                'All together again, they turn right and sprint happily off the screen!'
              );
            }
            break;
          }

          // 6. All 4 children turn right and accelerate smoothly off the right edge
          case SceneState.RESUME_RUNNING: {
            const runSpeeds = [2.52, 2.46, 2.42, 2.38];
            const exitEdgeX = worldHalfWidthAtOrigin + 1.25;
            let allExited = true;

            children3D.forEach((child, idx) => {
              child.yaw = MathUtils3D.dampAngle(child.yaw, Math.PI / 2, 8.5, dt);
              child.vel.z = MathUtils3D.damp(child.vel.z, (child.zLane - child.pos.z) * 3.5, 6, dt);

              const startDelay = idx * 0.08;
              if (director.stateTime > startDelay) {
                child.vel.x = MathUtils3D.damp(child.vel.x, runSpeeds[idx], 5.5, dt);
              }

              if (child.pos.x < exitEdgeX) {
                allExited = false;
              }
            });

            if (allExited) {
              transitionScene(
                SceneState.IDLE_WAITING,
                'Waiting for 10 seconds of stillness (or click "Trigger Now")...'
              );
              scheduleIdleTimer();
            }
            break;
          }
        }

        // Step biomechanics & skeletal transforms for all visible children
        if (director.state !== SceneState.IDLE_WAITING) {
          children3D.forEach((child) => child.update(dt));
        }

        updateDust3D(dt);
      }

      ['pointermove', 'pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel'].forEach((evt) => {
        window.addEventListener(
          evt,
          () => {
            if (director.state === SceneState.IDLE_WAITING) {
              scheduleIdleTimer();
            }
          },
          { passive: true }
        );
      });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          window.clearTimeout(idleTimer);
          if (animationFrameId !== null) {
            window.cancelAnimationFrame(animationFrameId);
            animationFrameId = null;
          }
          return;
        }

        if (director.state === SceneState.IDLE_WAITING) {
          scheduleIdleTimer();
        } else {
          container.classList.add('is-visible');
          startAnimationLoop();
        }
      });

      reducedMotionPreference.addEventListener('change', () => {
        if (reducedMotionPreference.matches) {
          window.clearTimeout(idleTimer);
          if (animationFrameId !== null) {
            window.cancelAnimationFrame(animationFrameId);
            animationFrameId = null;
          }
          container.classList.remove('is-visible');
        } else if (director.state === SceneState.IDLE_WAITING) {
          scheduleIdleTimer();
        } else {
          container.classList.add('is-visible');
          startAnimationLoop();
        }
      });

      function animate(now) {
        animationFrameId = null;
        if (document.hidden || reducedMotionPreference.matches) {
          return;
        }

        const dt = Math.min((now - prevTime) / 1000, 0.05);
        prevTime = now;

        updateDirector(dt);

        camera.position.lerp(camPosTarget, 1 - Math.exp(-6 * dt));
        camera.lookAt(camLookTarget);
        renderer.render(scene, camera);

        if (director.state === SceneState.IDLE_WAITING) {
          container.classList.remove('is-visible');
        } else {
          animationFrameId = window.requestAnimationFrame(animate);
        }
      }

      function startAnimationLoop() {
        if (animationFrameId === null && !document.hidden && !reducedMotionPreference.matches) {
          prevTime = performance.now();
          animationFrameId = window.requestAnimationFrame(animate);
        }
      }

      scheduleIdleTimer();
    })();
