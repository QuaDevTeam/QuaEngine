// Colour filters of QuaEngine images, and the picture of a blurred group.
Shader "Hidden/QuaEngine/Projection"
{
    Properties
    {
        [PerRendererData] _MainTex ("Texture", 2D) = "white" {}
        _StencilComp ("Stencil Comparison", Float) = 8
        _Stencil ("Stencil ID", Float) = 0
        _StencilOp ("Stencil Operation", Float) = 0
        _StencilWriteMask ("Stencil Write Mask", Float) = 255
        _StencilReadMask ("Stencil Read Mask", Float) = 255
        _ColorMask ("Color Mask", Float) = 15
        _Premultiplied ("Premultiplied", Float) = 0
        _MatrixCount ("Color matrices", Float) = 0
    }
    SubShader
    {
        Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" "PreviewType" = "Plane" }
        Stencil
        {
            Ref [_Stencil]
            Comp [_StencilComp]
            Pass [_StencilOp]
            ReadMask [_StencilReadMask]
            WriteMask [_StencilWriteMask]
        }
        Cull Off
        Lighting Off
        ZWrite Off
        ZTest [unity_GUIZTestMode]
        Blend One OneMinusSrcAlpha
        ColorMask [_ColorMask]
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #pragma multi_compile_local _ UNITY_UI_CLIP_RECT
            #include "UnityCG.cginc"
            #include "UnityUI.cginc"

            sampler2D _MainTex;
            float4 _ClipRect;
            float _Premultiplied;
            float _MatrixCount;
            // Rows of [r, g, b, offset], three for each of up to 8 matrices.
            float4 _MatrixRows[24];

            struct Input { float4 vertex : POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; };
            struct Varying { float4 vertex : SV_POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; float2 place : TEXCOORD1; };

            Varying vert(Input v)
            {
                Varying o;
                o.vertex = UnityObjectToClipPos(v.vertex);
                o.color = v.color;
                o.uv = v.uv;
                o.place = v.vertex.xy;
                return o;
            }

            float4 frag(Varying i) : SV_Target
            {
                float4 pixel = tex2D(_MainTex, i.uv);
                float3 rgb = pixel.rgb * i.color.rgb;
                float alpha = pixel.a * i.color.a;
                if (_MatrixCount > 0.5)
                {
                    // CSS filters work on sRGB values.
                    #ifndef UNITY_COLORSPACE_GAMMA
                    rgb = LinearToGammaSpace(rgb);
                    #endif
                    [unroll] for (int m = 0; m < 8; m++)
                    {
                        float4 value = float4(saturate(rgb), 1);
                        float3 next = float3(dot(_MatrixRows[m * 3], value), dot(_MatrixRows[m * 3 + 1], value), dot(_MatrixRows[m * 3 + 2], value));
                        rgb = m < _MatrixCount ? next : rgb;
                    }
                    rgb = saturate(rgb);
                    #ifndef UNITY_COLORSPACE_GAMMA
                    rgb = GammaToLinearSpace(rgb);
                    #endif
                }
                float4 color = float4(rgb * (_Premultiplied > 0.5 ? i.color.a : alpha), alpha);
                #ifdef UNITY_UI_CLIP_RECT
                color *= UnityGet2DClipping(i.place, _ClipRect);
                #endif
                return color;
            }
            ENDCG
        }
    }
}
